# Site content on `todayweather.ai` for the AdSense re-review (#3452)

Inputs: [intent](../intent/issue-3452.md) · [landing specification](landing.md) · [landing deployment runbook](../docs/operations/landing-deploy.md) · [WebApp ads specification](issue-3277.md) · [mobile focus cities](../docs/operations/mobile-focus-cities.md) · [mobile API flow](../docs/architecture/mobile-api.md) · [plan](../plans/issue-3452.md). Tracker: [#3452](https://github.com/WizardFactory/TodayWeather/issues/3452), SC-1 to SC-8 = #3453 to #3460.

Status: contract for implementation. Repository facts are those of master `fcc075c40`; live facts were measured on 2026-12-13.

## What changes and what stays

`todayweather.ai` gains pages that a crawler and a reader can read without JavaScript:

- a weather page for each of 62 cities, regenerated every hour;
- a city index per language;
- guides, a help page, an about page and an updates page, each in seven languages;
- a generated `sitemap.xml` and a `404` page.

The three Korean marketing pages stay hand-written and keep their release procedure; they gain links to the new sections. `/app-ads.txt`, `/ads.txt`, `/mobile/*`, `/robots.txt`, the root icons and `/landing-assets/*` are not written by anything this specification adds. The WebApp stays a client-rendered PWA; its only change is a block shown without JavaScript (SC-7). No page on `todayweather.ai` loads an ad script, and the WebApp ad contract of [#3277](issue-3277.md) is unchanged.

Decisions that are settled (AK, 2026-12-13) are listed in the [intent](../intent/issue-3452.md) and are not repeated as options here.

## Page set and addresses

Languages: `ko`, `en`, `ja`, `de`, `fr`, `pt`, `es`. All new addresses end with a slash and are lowercase.

| Page | Address | Languages |
| --- | --- | --- |
| City weather | `/{lang}/weather/{city}/` | the city's language only |
| City index | `/{lang}/weather/` | every language that has a city (all seven) |
| Guide index | `/{lang}/guide/` | seven |
| Guide | `/{lang}/guide/{topic}/` | seven |
| Help | `/{lang}/help/` | seven |
| About | `/{lang}/about/` | seven |
| Updates | `/{lang}/updates/` | seven |
| Not found | `/404.html` | English text with links to the seven city indexes; a missing address answers `404` with this page |

- `{city}` and `{topic}` match `[a-z0-9-]{1,64}`. A city that is in the WebApp catalog uses its catalog id (`seoul`, `new-york`).
- A city has one page, in its language. It is not repeated in other languages.
- The page list is data: one manifest produced by the site build names every page with its address, kind, language, the addresses of its other-language versions, and the time its content last changed. The sitemap, the checks and the publisher read that manifest; none of them keeps its own list. The not-found page is in the manifest for the checks and the publisher and is left out of the sitemap.
- The home link of a new page is `/` for Korean. For another language it is `/{lang}/` once that marketing page exists in the manifest (landing plan, not this work), and the language's city index until then.

### Cities

62 cities, in the file `landing/site/cities.json` (one entry per city: slug, name in its language, country, language, time zone, latitude and longitude as requested).

| Language | Cities |
| --- | --- |
| `en` (21) | New York, Los Angeles, Chicago, Miami, Houston, Philadelphia, Dallas, Washington DC, Atlanta, Seattle, Detroit, San Jose, Minneapolis–Saint Paul, Phoenix, London, Manchester, Toronto, Sydney, Melbourne, Auckland, Dublin |
| `ko` (17) | Seoul, Busan, Daegu (focus cities); Incheon, Daejeon, Gwangju, Ulsan, Jeju, Gangneung, Suwon, Chuncheon, Cheongju, Jeonju, Pohang, Mokpo, Yeosu, Andong (page only) |
| `es` (7) | Mexico City, Madrid, Barcelona, Buenos Aires, Bogotá, Santiago, Montevideo |
| `de` (6) | Berlin, Dortmund, Cologne, Frankfurt am Main, Zürich, Vienna |
| `fr` (4) | Paris, Lyon, Montréal, Brussels |
| `pt` (4) | São Paulo, Rio de Janeiro, Recife, Lisbon |
| `ja` (3) | Tokyo, Osaka–Kyoto, Nagoya |

- The 14 page-only Korean cities are not focus cities. [Mobile focus cities](../docs/operations/mobile-focus-cities.md) stays at 48 and is not edited.
- A metropolitan area with two names is one page at one point. Coordinates of a catalog city are the catalog's; other cities use the weather point of the [focus-city research record](../docs/evidence/research/mobile-markets-2026-11-20/city-comparison.csv), rounded to three decimals.

## City weather page

### Request

One request per city and run, to the public API through CloudFront:

```
GET https://todayweather.wizardfactory.net/weather/v000903/coord/{lat},{lon}?temperatureUnit=C&windSpeedUnit=m%2Fs&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit={airUnit}&airForecastSource=kaq
Accept: application/json
Accept-Language: {city language}
Origin: https://app.todayweather.ai
User-Agent: TodayWeatherSiteBuilder/1 (+https://todayweather.ai)
```

- Path, query, `Origin` and `Accept-Language` are what the WebApp sends for the same place and UI language. The API's CloudFront cache keeps an answer for 300 seconds and keys it by exactly these, so a reader of the WebApp and the generator can reuse each other's answer. The path and query come from one function in `@todayweather/core` that the WebApp's transport also calls; equality is by construction, not by a copied string.
- `airUnit` is the regional default the WebApp gives a first-time visitor of the city's country: `airkorea` for Korea, `airnow` elsewhere. The regional unit table moves from `web/src/locale.ts` into `@todayweather/core` so that Node code can read it; the WebApp's behaviour does not change.
- The `User-Agent` separates the generator's requests in the access logs. It is not part of the cache key.
- The generator never calls the service host, an API path that writes (`/gather/*`), or a provider. It makes no other API call for a city page.
- Limits follow the WebApp's transport: 15-second timeout, one retry after one second for a `502` or a network failure, answers over 2 MB or with a non-JSON content type are failures, `429` and `503` are failures without retry. At most four requests run at a time.

### Content

The answer is normalized by `normalizeWeather` of `@todayweather/core` with the regional default units of the city's country (for example °F and mph in the United States, mph and °C in the United Kingdom). The page prints, in its HTML:

1. The city name and the data time (below), in the city's time zone, as text and as a `<time datetime>` value.
2. Current temperature and sky text, and the other current values the answer has (feels-like temperature, humidity, wind, precipitation).
3. The comparison with yesterday at the same hour, as the sentence the WebApp uses (`weather.yesterday.same|warmer|colder`) with the difference computed as the WebApp computes it (one decimal in °C, none in °F).
4. Hourly forecast: the rows of the answer from the data time through 24 hours after it, at the intervals the answer has. A Korean answer mixes one-hour rows for the nearest hours with three-hour rows after them; the page prints each row with its own time and invents or interpolates none. An answer with fewer rows prints those it has.
5. Daily forecast: every day the answer provides.
6. PM10 and PM2.5 with their value, grade word and the air source.
7. Data sources as the WebApp names them for the same answer (the weather source, the Visual Crossing credit link on an overseas page, the air source), the statements of the landing footer (not a government service, measurements can be late or wrong), and a link that opens the city in the WebApp.

Rules:

- **Missing parts are left out.** `normalizeWeather` turns sentinels into null; a null value is not printed and a section with no rows is not printed. No placeholder, dash or zero stands in for a missing value. Without yesterday's temperature the comparison sentence is absent.
- **Server text is printed as it arrives.** The page does not translate it. For `es`, `pt` and `fr` the server answers in English until [#2612](https://github.com/WizardFactory/TodayWeather/issues/2612) ships; the generator needs no change when it does.
- **Page text** (headings, labels, the comparison sentence, grade words) comes from catalogs in the city's language. Wording that exists in the WebApp catalogs (`web/src/i18n/<lang>.ts`) is read from them; wording that only these pages need lives in a landing catalog with the same seven languages and the same keys in each.
- **Dates, times and numbers** follow the WebApp's regional format rules for the city's country and language.
- **The WebApp link** is `https://link.todayweather.ai/place/{id}` for a catalog city and `https://link.todayweather.ai/loc?lat=&lon=&name=` otherwise, the two forms the WebApp's own share function produces. The coordinates are the city's public point, not a reader's position.
- **Title and description** are fixed per city and do not contain the current figures.
- The page is complete without JavaScript and contains no script except structured data.

### Data time

- A city page has one data time: `observedAt` of the normalized answer, the value the WebApp shows in its footer (the station's observation time for Korea, the time of the current conditions overseas).
- `observedAt` is a wall time without an offset: Korea Standard Time for a Korean city, the city's local time overseas. The generator turns it into an instant with the city's IANA time zone from the city list and the runtime's zone data. A wall time that occurs twice when daylight saving ends takes the earlier instant.
- That one instant is the `<time datetime>` of the page (written with its offset), the page's `lastmod` in the sitemap, the data time of the stored answer (below), and the input of the freshness check.
- A data time that is absent, cannot be parsed, or lies more than ten minutes after the run's clock makes the city fail.
- A page never goes back in time while its city's request stays the same. The service can answer `200` with stored overseas data up to six hours old, so an answer whose data time is earlier than that of the city's stored answer is not used. The city is not counted as failed.
- The rule is bound to the request, not to the address. After a change of a city's coordinates, language, air unit or time zone in the city list, the first accepted answer of the new request is published even when its data time is earlier than that of the page it replaces at the same address (by up to six hours for an overseas city). AK accepted this on 2026-12-13: such a change is a reviewed source change, it is rare, and the page shows the weather of the new request with its own data time.

### Stored answers and failure

The weather of a page and its HTML are separate. The job keeps the newest accepted answer of each city, and every run renders every city page again from an answer with the current templates.

- **Stored answer.** One object per city in the job's private state store: the answer as received, the request it answers (coordinates, language, air unit) and the city's time zone at that time, its data time and the time it was fetched. Nothing else is state: the job keeps no counter and no list of published pages.
- **A stored answer is used only for the request it answers.** When a city's coordinates, language, air unit or time zone in the city list differ from those of its stored answer, that stored answer is ignored, for rendering and for the comparison of data times, as if the city had none. A new answer is then accepted on its own merits, and until one arrives the city is left out of the index and the sitemap; the page published before the change stays at its address until the new page replaces it.
- **Accepting an answer.** A new answer is accepted when it is read and normalized without an error, has a current temperature, has a valid data time, and that data time is not earlier than the stored answer's. An accepted answer replaces the stored one.
- **A city fails in a run** when its request fails or its answer is not accepted for any reason other than being earlier. Every error raised while an answer is read or normalized (`normalizeWeather` throws on an unsupported or incomplete answer) is the failure of that city alone; the run continues with the other cities and names the failed ones in its summary.
- **The page of a city** is rendered from the accepted answer, or from the stored answer when the new one failed or was earlier. Its data time is that answer's, so a page that could not be refreshed shows its real age and keeps its `lastmod`, while a change or a revert of a template reaches it in the next run like every other page.
- **A city without any stored answer** that fails is left out of that run: no page, no index link, no sitemap entry.
- A city's failure alone does not fail the run. After publishing, the freshness check fails the run when a city of the list has no page or a data time older than six hours. The failed run is the alarm the owner receives (Hourly publication). It is one of the causes that fail a run; the others are an install or a build that fails, a tree that fails its checks, an access error, a failed write and a summary that cannot be written.
- A page is never published with a part that failed validation (below); a run that cannot validate its tree writes neither answers nor pages, only its summary.

## Site build

The landing gets a small build under `landing/site/`, run by the repository's Node tooling. It has three inputs and one output:

- **Sources**: templates for the page shell (header, navigation, footer, language links), a stylesheet, the city list, the catalogs, and the guide, help, about and updates content. Content sources hold text and structure, not HTML; the templates escape everything they print.
- **City answers**: for each city the answer the page is rendered from (accepted in this run, or stored), for the city pages only.
- **Git facts**: the time of the last change to each content page's sources, and the list of final release tags with their dates. The updates page and the `lastmod` values are computed from them. Tests give them to the build as data, like the answers.
- **Output**: a directory tree in the shape of the site (`{lang}/weather/seoul/index.html`), the manifest, `sitemap.xml`, `404.html`, and the stylesheet under a content-addressed name.

Rules:

- Building the content pages needs no network and is deterministic: the same sources and the same Git facts give the same bytes. A new final tag is a changed input: it adds an entry to the updates pages, and it changes their `lastmod` only when its date is later than the `lastmod` they had.
- The build has no dry-run, mock or mode switch. Tests give it recorded answers through its inputs.
- The new pages use the system font stack. The subset font `landing-sans.woff2` holds only the characters of the hand-written pages and stays theirs.
- Style comes from the design tokens and one new stylesheet; pages contain no `style` attribute and no `<style>` element. Layout works at phone and desktop widths and in dark mode, as the marketing pages do.
- Stylesheets are published as `/site-assets/{first 12 hex digits of SHA-256}/…` and never overwritten. `/landing-assets/*` stays the marketing pages'.
- New pages carry no analytics script. The consent text of the landing exists in Korean, English and Japanese only, and German, French, Portuguese and Spanish readers are mostly in the EU. Visits are measured from Search Console and the CloudFront logs (SC-1). The marketing pages' analytics are unchanged.

### Checks on the built tree

`npm run test:site` is the one command for this work: the unit tests under `landing/site/`, the tests of the job's template, and the checks of the built content pages described here. `npm run test:landing` stays the check of the three marketing pages and keeps running from a source archive without Git history or installed packages, as the manual release needs. The landing workflow runs both; for the site check it installs the packages and fetches the full history first, and it also starts on changes to the build's inputs outside `landing/` (`packages/weather-core/**`, `web/src/i18n/**`, `web/src/locale.ts`, and the service's threshold source `server/lib/aqi.converter.js` that the content tests read) and to the test files, so a change to the publisher, to the template under `infra/landing/`, to a shared input or to a test alone runs them. The unit tests under `landing/site/` have their own test configuration; the root one, which the web workflow uses, does not include them and is unchanged. A test reads the workflow file and fails when an input of the site tests is missing from either of its two path lists. The checks apply to every page of the tree, in every run:

- the file exists, declares `<html lang>` of its language, its own canonical address, a title and a description;
- no `<script>` other than `type="application/ld+json"`, no `<style>`, no `style=`, no reference to the API host, no ad script;
- every local link and asset resolves to a manifest page, a built file or a known existing address of the site (`/`, `/ko/compare/`, `/ko/widget/`, `/mobile/*`, root icons);
- once the marketing pages link to the new sections (SC-5c), every page of the sitemap is reachable from `/` within three links (the marketing home page is read from `landing/ko/index.html`); the not-found page is outside this check;
- pages with other-language versions declare `hreflang` alternates, including `x-default` to English, and the alternates point back;
- no catalog key, placeholder or empty heading appears in the HTML;
- structured data parses as JSON-LD with the required properties of its type.

The existing checks of the three marketing pages stay and keep running without installed packages or Git history. Their list of pages (the three files, their canonical addresses and the sitemap they are compared with) is unchanged. SC-5c adds two things to them: a link from a marketing page to a generated address is accepted when it is one of the three linked addresses (`/ko/weather/`, `/ko/guide/`, `/ko/help/`), which have no file in the source archive, and the home page may hold exactly one `application/ld+json` script while every other script stays forbidden. That each of the three linked addresses is a page of the built tree is checked in `npm run test:site`. The new Korean link text is added to the subset font, whose glyph check stays.

## Guide, help, about and updates content (SC-6)

- **Guides**: eight topics, each in seven languages:

  | Topic slug | Subject |
  | --- | --- |
  | `yesterday` | Reading the comparison with yesterday |
  | `feels-like` | Feels-like temperature |
  | `fine-dust` | PM10 and PM2.5 grades and the standards the product applies |
  | `uv-index` | UV index |
  | `warnings` | Weather warnings and where they come from |
  | `precipitation` | Precipitation probability and amount |
  | `data-sources` | Data sources and how often each is updated |
  | `widgets` | Home-screen widgets |

- **Help**: the WebApp's help sections (`help.*` catalog keys: install, privacy, offline, notifications, sky theme, units, sources, accessibility), read from the WebApp catalogs so the two cannot drift.
- **About**: operator, contact, data sources, and the statement that the product is not a government service.
- **Updates**: product releases with their dates, from the final release tags only (`android/vMAJOR.MINOR.PATCH`, `ios/vMAJOR.MINOR.PATCH`). Candidate tags (`-rc.N`) are not listed: a failed candidate keeps its tag. The date is the date of the annotated final tag, which is created when the release reaches production; entries are ordered newest first.
- **Original text.** Guides describe this product's behaviour and cite the official source of every standard they state, with a link. No text is taken or rewritten from another site.
- **Figures from one source.** A grade table or threshold is rendered from one tracked data file per standard, which names its official source. A test compares that file with the thresholds the service applies (`AqiConverter` in `server/lib/aqi.converter.js`). Where the product's rule differs by region, a language's page shows what the product shows in that language's regions.
- **Translations** use natural everyday wording, as #2613 requires. Each page links to its six other-language versions.

## Site structure and discovery (SC-5)

- **Navigation.** Every new page has the shared header and footer in its language: home, weather by city, guides, help, about, updates, and the policy and support links of `/mobile/*` in that language. The links are rendered from the manifest: a section appears in a language only when its page exists in that language, so the tree of every intermediate pull request, and of every run, is complete in itself. The three marketing pages gain links to the Korean city index, guide index and help page in a separate change (SC-5c) that is merged only after those three pages answer `200` on the public edge: the manual release packages the marketing pages from `master`, so a link merged earlier could be released before its target exists. `/mobile/*` is not edited.
- **Language links.** City indexes and content pages link to the same page in the other languages. A city page links to its language's index, and each index links to the other languages' indexes.
- **Sitemap.** `sitemap.xml` is generated from the manifest and the three marketing addresses: every page of the manifest with `lastmod` and its language alternates, and each marketing address with its address only, as it is listed today. The marketing pages are published by the manual release, so the build does not know when their public version changed, and a date read from their sources would move before the release does. One function gives the set of sitemap addresses: the pages of the manifest other than the not-found page, plus the marketing addresses read from `landing/root/sitemap.xml`. That file stays in the source as the checked list of the marketing pages and is no longer uploaded. The generator and the live check both use this function. `lastmod` is the data time for a city page and, for a content page, the time its sources last changed; for the updates page it is the later of that time and the date of the newest final tag the page lists, because a new release changes the page without a change to its sources. It is never the build time. `robots.txt` is unchanged and already names the sitemap.
- **Structured data.** `Organization` and `WebSite` on the Korean home page (the one exception to its no-script check), `BreadcrumbList` on city, guide, help, about and updates pages, `FAQPage` on the help page. No weather-specific schema type is invented.
- **Routing.** `infra/landing/route-request.js` gains one rule in place of a page list: an address `/{lang}/{weather|guide|help|about|updates}` with an optional `/{slug}` is rewritten to its `index.html` object when it ends with a slash and redirected with `301` to the slash form, query preserved, when it does not. Every other request behaves as today, including `/ko/compare/`, `/ko/widget/`, the protected paths and unknown paths. The function stays below the CloudFront Functions size limit of 10 KB.
- **Not found.** The distribution answers a missing object with the content of `/404.html` and status `404` (custom error responses for the origin's `403` and `404`). No path is rewritten to `200`. `/404.html` requested by its own address is an ordinary object and answers `200`; the page declares `noindex` and is not in the sitemap. The live check command requests it by its own address like every page of the manifest (`200`, content type, heading, `noindex`), from the first publishing build on, and does not request a missing address. The status of a missing address is a runbook request: `403` before the error responses exist, as today, and `404` with the page's heading after they are added, when `/404.html` itself is requested once more (`200`). The runbook's precondition "`CustomErrorResponses.Quantity` is `0`" becomes "no custom error response has response code `200`". The error responses are added only after `/404.html` is public (the job's first run), not together with the routing function.
- **Owner operations** for SC-5, each with the configuration recorded before and after and the rollback named, as the [runbook](../docs/operations/landing-deploy.md) does for releases: publish the routing function; confirm that the function and a security headers policy apply to the behaviour that serves the six other language prefixes, and add behaviours only if they do not; read the cache policy of every behaviour that serves the new addresses and `sitemap.xml` and confirm that it honours the objects' `max-age=0, must-revalidate`; after the first run, add the two error responses with an error caching time of at most five minutes, then check a changed page and a missing address on the public edge.

## Hourly publication (SC-4)

- **Job.** The job runs on AWS, in the account of the landing bucket. An EventBridge schedule starts an AWS CodeBuild project every hour, at a minute away from the top of the hour. The project has no source connection: its build specification is written in the template and does two things only. It clones the public repository's `master` over HTTPS without a credential, with the full history and the tags, and it runs the repository's commands from that checkout (install from the lockfile, then the publishing command). Everything that changes with the code stays in the repository; the logic is under `landing/` and the resource definitions under `infra/landing/site-publish/`. The project allows one build at a time, so a run does not start while the previous one runs. No GitHub workflow publishes, GitHub holds no AWS access for this job, and AWS holds no GitHub token. Reason (AK, 2026-12-13): in the two weeks to 2026-12-12 the scheduled workflows of this repository (`web-live-smoke`, `android-release`, `ios-release`) started 1 to 21 hours after their time and skipped days.
- **What a run does**, in order: build the content pages; read the stored answers; request the cities and decide the answer of each; build the city pages, the indexes and the sitemap; run the checks on the whole tree; publish; check freshness; write the run summary.
- **State store.** A private bucket that belongs to the job and is created with it holds the stored answers (`answers/{city}.json`) and the run summaries (`runs/…`, expired after 35 days). It is not served by any distribution.
- **Keys the job writes** in the landing bucket: the pages of the manifest, `sitemap.xml`, `404.html` and `site-assets/*`. The project's service role allows `PutObject` and `GetObject` on exactly these key patterns: `{lang}/weather/*`, `{lang}/guide/*`, `{lang}/help/*`, `{lang}/about/*` and `{lang}/updates/*` for the seven languages, `site-assets/*`, `sitemap.xml` and `404.html`. It allows `ListBucket` only under those prefixes, reading and writing its state store, and writing its own log group. Nothing else: not `index.html`, `ko/index.html`, `ko/compare/*`, `ko/widget/*`, `landing-assets/*`, `robots.txt`, `app-ads.txt`, `ads.txt`, `mobile/*`, `og/*` or the icons. It has no delete permission and no CloudFront permission, so the job deletes nothing and creates no invalidation.
- **Access.** The role trusts only the CodeBuild service acting for this project (a condition on the project's ARN). The schedule is the only member of a schedule group created for this job. Its role is trusted only by the scheduling service, with conditions on that group's ARN and on the account (EventBridge Scheduler accepts a schedule group, not a single schedule, as the source of this condition), and allows starting this one project and nothing else. No long-lived key exists. Pull-request CI needs no secret.
- **Published objects.** The run lists the landing bucket under its prefixes to learn which keys exist, and reads the `content-sha256` metadata of each. A missing key, or a missing stored answer, is known from a listing; an access error is never read as "missing" and fails the run before anything is written.
- **Unchanged files are not uploaded.** A file whose SHA-256 equals the published object's `content-sha256` is skipped. A stylesheet is uploaded only if its content-addressed key does not exist.
- **Order.** Accepted answers first, then stylesheets, then city and content pages, then the indexes, then `404.html`, then `sitemap.xml`. For a city whose request did not change, the stored answer is therefore never older than the page; the sitemap never lists a page that was not uploaded. The run summary is written last in every outcome.
- **A failed write** stops the run at that key: the later keys and the sitemap are not written, and the run fails. What holds in that state: every uploaded page has its stylesheet; the previous sitemap and every earlier page stay as they were; no page of a city whose request did not change shows older weather than before. What can happen: after a change of a city's request, the new answer is stored and the write of its page fails, so the page of the earlier request stays public until the next run; a page uploaded in that run links to a page or index that is new in the same run and not uploaded yet (a first publication, a new section or a new language). The next run renders the same tree from the stored answers, uploads what differs and writes the sitemap; nothing needs to be repaired by hand.
- **Cache and type.** HTML pages and `404.html` are stored with `Content-Type: text/html; charset=utf-8` and `Cache-Control: public, max-age=0, must-revalidate`; `sitemap.xml` with `application/xml; charset=utf-8` and the same cache header; stylesheets under `site-assets/*` with `text/css; charset=utf-8` and `public, max-age=31536000, immutable`.
- **One writer per key.** `sitemap.xml` belongs to the job from the merge of SC-4: that change removes it from the packaging, the upload list and the rollback of the manual release in the runbook. Until the job's first build the published sitemap stays the one of the last manual release, and nothing writes it. The first publishing build of the activation is started only when that runbook change is on `master` and the handover check it adds to the runbook has been made: no manual release or rollback begun under the earlier procedure is still open. A bundle packaged before the change contains `sitemap.xml` and is not uploaded again; a later rollback to a release made before the change restores the three documents from their recorded versions and leaves `sitemap.xml` as the job wrote it. The runbook change also covers its check after a release: a missing address is expected to answer `403` before the error responses exist and `404` with the not-found page after.
- **Merging is publishing.** A change to the content pages, templates, stylesheet or the job's commands that is merged into `master` is published by the next run. Pull requests that touch them say so, and AK's approval of the merge is the approval of that publication. A bad change is undone by reverting the merge: the next run renders every page, also those whose weather did not change, from the reverted sources. An operator who repeats a run starts a new build of the project, which reads the current `master`; an earlier build is not retried. The bucket keeps earlier versions.
- **Old versions.** The bucket is versioned. A lifecycle rule expires non-current versions under the job's key patterns after 7 days.
- **Removed pages.** The job does not delete. Removing a city or a page is a manual, owner-approved deletion after the source change. A page added by a change that is later reverted stays reachable at its address, unlinked and absent from the sitemap, until that deletion. A deletion is made after a run has succeeded on the changed sources, so no published page links to the deleted address.
- **Alarms.** Two signals reach the owner by e-mail: a failed build, and no successful build for three hours. The second covers a schedule that did not start, which the job itself cannot observe.
- **Run summary.** Every run whose command starts writes one summary to the state store as its last step, whatever the outcome, also after a failed write or a failed validation: start and end, the commit, each city's outcome (accepted, stored answer used, failed, absent) and data time, and the keys actually written with their times. A summary that cannot be written fails the run; what the run published stays published. A build that fails before the command starts has no summary. The summaries are for diagnosis: they name the cities that failed in a run and what the run wrote. SC-8 does not compute from them.
- **Stopping.** Disabling the schedule stops new runs; published pages then stay as they are and age. A manual restore of an object is made only after the schedule is disabled and no build is running or waiting; its date and keys are noted for the readiness record.
- **Provider budget.** A city that is requested every hour costs the service one Visual Crossing call an hour when no other reader asked in that quarter of an hour: 25 records for the first call of a local day and 1 record for each later one, about 48 a day, and 49 once for a place that was never requested ([collection notes](../docs/architecture/weather-collection.md), [deployment notes](../docs/operations/visual-crossing-deploy.md)). For the 45 overseas cities that is at most about 2,200 records a day, less wherever app users already ask for the same place. The free allowance is 1,000 a day and `VC_DAILY_RECORD_LIMIT` is shared with app users, who are served stored data when it is reached. AK decided on 2026-12-13 that the plan and limit do not gate this work: the cadence stays hourly for every city, and no confirmation step precedes the first scheduled run. The 17 Korean cities read data the service already collects.
- **Activation** is an owner operation, in this order: deploy the job's resources with the schedule disabled and add the lifecycle rule; simulate the role's policy; receive the no-success alarm, which fires by itself about three hours after the deployment because no build has succeeded yet; start a build by hand with an overriding build specification that only exits with an error, and receive the failed-build alarm; make the handover check for `sitemap.xml` (Publishing, one writer per key); start a normal build by hand and run the live check against the public edge with the city list: all 62 city pages must be public, each in the sitemap, with a current data time and the content types above, and `/404.html` must answer `200` at its own address. If a city is missing, a further build is started; the schedule is enabled only when all 62 are public or AK approves the named exceptions. After enabling, the first build that the schedule itself started is read: its initiator and its result.

## WebApp host (SC-7)

- `web/index.html` gains a `<noscript>` block with the product name, one sentence about it, and links to `https://todayweather.ai/` and the Korean city index. It contains no script, no inline style, no `http-equiv` and no policy text, so the document policy of #3277 and its checks are unaffected.
- `app.todayweather.ai/robots.txt` is **not** added. A missing `robots.txt` already means that crawling is allowed, and adding the file needs a change to the uploader's allowlist, the edge function, its copy in the stack template and the live function. This narrows [#3459](https://github.com/WizardFactory/TodayWeather/issues/3459), whose text asks for the file; AK agreed on 2026-12-13, and the issue text says the same.

## Measurement and the re-review (SC-1, SC-8)

- **SC-1.** `todayweather.ai` is verified as a domain property in Google Search Console (DNS `TXT` record in Route 53) and registered in Naver Search Advisor; both show the sitemap as submitted and read. The baseline covers the 28 days before the hourly schedule is enabled, for `todayweather.ai` and `app.todayweather.ai` separately: indexed pages, impressions and clicks from the two consoles, and daily visits from the CloudFront logs. A source that has no data for the period is recorded as having none, not as zero. The coordinator reads the figures with AK's approval. Figures, account identifiers, console captures and the text of Google's answers stay in the private GTM workspace, outside this repository; the [monetization runbook](../docs/operations/monetization.md#webapp-ads-3277) names where each figure is read and its date range, and records each review as a dated one-line result, starting with the 2026-12-12 answer.
- **SC-8** has three steps in time.
  1. *Readiness record*, after SC-1 to SC-7 are merged and their owner operations are done: the job ran for 14 days after the schedule was enabled; the record lists every time one of the two alarms went off in those 14 days, with its date and cause, read from the alarms' history and checked against the project's list of builds (builds per day, failed builds, gaps of more than three hours between successful builds); the live check passes on the day of the record: every sitemap address returns `200` with its content, every city page is public and under six hours, and pages over 90 minutes are listed; no alarm is open. The record does not reconstruct the age of each page between runs and states no bound for it. What each source shows: the alarms and the list of builds show how the job ran, and a build fails for any cause (an install, the checks on the tree, a write, the freshness check, the summary); the live check shows the public pages at the time it runs and nothing about the time before. The cause of each failed build is named from its log and its run summary: it is recorded as a stale or missing city page only when they show that, and as unknown when neither is available any more. A manual restore made in the period is listed with its date and keys; the pages it published are outside what the alarms show. An alarm that went off and a manual restore are for AK's decision and do not block by themselves (AK, 2026-12-13). AWS keeps the alarm history for 30 days by its current guide and the list of builds for a year, so the record is written within two weeks after the period ends. Search Console shows city and guide pages indexed; `es`, `pt` and `fr` city pages show server text in their language, or AK decides to proceed without it; the AdSense policy center shows nothing else; the landing user manual shows the new sections.
  2. *The request* in the AdSense console, with AK's approval when it is made.
  3. *The answer*, recorded in the runbook as a dated one-line result and on #3277.

## Verification

| Outcome | How it is shown |
| --- | --- |
| O1 pages readable without JavaScript | Checks on the built tree in `npm run test:site`; after publication, a read-only live check command (`npm run check:site-live`) that takes the expected pages from the manifest of the sources and the city list and expects `200`, the content type and the heading of each. Against the public sitemap it compares the set of sitemap addresses that the generator's own function gives (the manifest pages other than the not-found page, plus the three marketing addresses): a missing and an unexpected address both fail, and every listed address must answer `200`. The not-found page is requested by its own address like the other manifest pages (`200`, `noindex`) and is outside the sitemap comparison. The command requests no missing address: that status is a runbook request, `403` before the error responses exist and `404` after (Routing). It requests only addresses under `https://todayweather.ai/`: a sitemap address outside it is a failure and is not requested. It does not follow redirects and judges the first response of each address. |
| O2 city pages current | Unit tests of request, normalization, missing parts, data time and failure with recorded answers; the run summaries and the two alarms, each alarm received once in the activation; the live check command reads each of the 62 city pages' `<time datetime>`: 90 minutes is the target it reports against and six hours is its failure. |
| O3 content in seven languages | Manifest test: every guide topic, help, about and updates page exists in seven languages with reciprocal alternates and no untranslated key. |
| O4 no ads | Built-tree check for ad scripts; the marketing page checks forbid every script except the one structured-data block; the live check command repeats the ad-script check on the public pages. |
| O5 re-review | Runbook record with dates; AdSense console state read in the browser. |
| Protected files and roles | Tests of the template: the job role's statements are evaluated against every job key and every protected key, so that a wildcard cannot cover a protected key; its trust names only CodeBuild for this project; the schedule's role can start only this project and is trusted only for the job's schedule group and account; the project has no source connection and its build specification clones this repository's `master` with history and tags and calls the repository's command; an IAM policy simulation in the activation; hashes of `app-ads.txt`, `ads.txt`, `index.html` and `mobile/*` before and after 24 runs in which no manual release took place (the baseline is taken again after a manual release such as OP-6, which changes `index.html` on purpose). |
| Stored answers and failure | Tests with in-test storage doubles: a failed city with a stored answer (page rendered from it, `lastmod` unchanged); a city whose normalization throws (that city fails, the others are published); a failed city without a stored answer (left out of index and sitemap); an answer earlier than the stored one (not used); a city whose coordinates or language changed (the stored answer is ignored: a failing request leaves the city out, a successful one is accepted and published even with a data time earlier than the page it replaces); a template change with unchanged weather (page uploaded with the new bytes, same data time); a write that fails midway (run stops, sitemap not written) and the following run (uploads the rest, writes the sitemap); an access error while reading state (nothing written); a summary after a failed write and after a failed validation, and a summary that cannot be written after the sitemap (the run fails, the pages stay); the content type and cache header of every kind of object. |
| Data time | Tests with recorded Korean and overseas answers, one in a zone with daylight saving: the same instant in the HTML, the sitemap and the stored answer; an invalid or future time fails the city. |
| Routing | Unit tests of the routing function for new, existing, protected and unknown paths; the live check command after the first publishing build, which includes `/404.html` at its own address (`200`, `noindex`); after the error responses are added, one request each for a missing address (`404` with the not-found page's heading) and `/404.html` itself (`200`). |

No test calls a provider or the live API. Live checks are read-only `GET` requests to public pages and run after the owner operations, not in pull-request CI.

## Assumptions and open points

- **Approval is not assured.** Google does not say which demand failed, and visits cannot be produced by this work.
- **#2612** delivers Spanish, Portuguese and French server text. Until then 15 city pages mix their language's labels with English server text; SC-8 checks this before the request.
- **Visual Crossing plan and limit** in production are unverified. By AK's decision of 2026-12-13 they gate nothing in this work.
- **Distribution behaviours.** Which behaviours of the landing distribution have the routing function and which headers policy is not recorded in the repository; SC-5 reads the live configuration before its owner operation.
- **CodeBuild.** That the build image provides Git and Node 22 is confirmed by the first build started by hand. Each run depends on GitHub and the package registry being reachable; when they are not, the run fails, the published pages stay and the alarm follows.
- **Provider terms.** The pages show the same data with the same credits as the public WebApp does; no separate permission for the static form was looked up.
- **Search Console and Naver** use AK's accounts; AK approved both registrations on 2026-12-13.
