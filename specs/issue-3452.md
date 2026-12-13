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
| Not found | `/404.html` (served with status `404`) | English text with links to the seven city indexes |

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
- That one instant is the `<time datetime>` of the page (written with its offset), the page's `lastmod` in the sitemap, the `data-time` metadata of the published object, and the input of the freshness check.
- A data time that is absent, cannot be parsed, or lies more than ten minutes after the run's clock makes the city fail.
- An answer whose data time is not later than the published page's is not published. The service can answer `200` with stored overseas data up to six hours old, and a page must not go back in time. The city is not counted as failed.

### Failure

- A city fails in a run when its request fails, when its answer has no current temperature after normalization, or when its data time is invalid (above). The run continues with the other cities and names the failed ones in its summary.
- **Kept pages.** For a failed city, and for a city whose answer is not newer than its published page, the run keeps the published page: it uploads nothing to that address and enters the page in the manifest as kept, with the data time read from the published object. The indexes, the links and the sitemap therefore describe the pages a reader is served, and a kept page's `lastmod` does not move. A kept page was checked by the run that published it and is not checked again.
- **A city that was never published** and fails is left out of that run's manifest: no index links to it and the sitemap does not list it.
- A city's failure alone does not fail the run. After publishing, the run fails when a city of the list has no published page or a data time older than six hours. The failed run is the alarm the owner receives (Hourly publication).
- A page is never published with a part that failed validation (below); a run that cannot validate its output publishes nothing.

## Site build

The landing gets a small build under `landing/site/`, run by the repository's Node tooling. It has two inputs and one output:

- **Sources**: templates for the page shell (header, navigation, footer, language links), a stylesheet, the city list, the catalogs, and the guide, help, about and updates content. Content sources hold text and structure, not HTML; the templates escape everything they print.
- **City answers**: the API answers of one run, for the city pages only.
- **Output**: a directory tree in the shape of the site (`{lang}/weather/seoul/index.html`), the manifest, `sitemap.xml`, `404.html`, and the stylesheet under a content-addressed name.

Rules:

- Building the content pages needs no network and is deterministic: the same sources give the same bytes.
- The build has no dry-run, mock or mode switch. Tests give it recorded answers through its inputs.
- The new pages use the system font stack. The subset font `landing-sans.woff2` holds only the characters of the hand-written pages and stays theirs.
- Style comes from the design tokens and one new stylesheet; pages contain no `style` attribute and no `<style>` element. Layout works at phone and desktop widths and in dark mode, as the marketing pages do.
- Stylesheets are published as `/site-assets/{first 12 hex digits of SHA-256}/…` and never overwritten. `/landing-assets/*` stays the marketing pages'.
- New pages carry no analytics script. The consent text of the landing exists in Korean, English and Japanese only, and German, French, Portuguese and Spanish readers are mostly in the EU. Visits are measured from Search Console and the CloudFront logs (SC-1). The marketing pages' analytics are unchanged.

### Checks on the built tree

`npm run test:site` builds the content pages and checks the output. `npm run test:landing` stays the check of the three marketing pages and keeps running from a source archive without Git history or installed packages, as the manual release needs. The landing workflow runs both; for the site check it installs the packages and fetches the full history first, and it also starts on changes to the build's inputs outside `landing/` (`packages/weather-core/**`, `web/src/i18n/**`, `web/src/locale.ts`). The checks apply to every page the build produced:

- the file exists, declares `<html lang>` of its language, its own canonical address, a title and a description;
- no `<script>` other than `type="application/ld+json"`, no `<style>`, no `style=`, no reference to the API host, no ad script;
- every local link and asset resolves to a manifest page (built or kept), a built file or a known existing address of the site (`/`, `/ko/compare/`, `/ko/widget/`, `/mobile/*`, root icons);
- once the marketing pages link to the new sections (SC-5b), every page is reachable from `/` within three links (the marketing home page is read from `landing/ko/index.html`);
- pages with other-language versions declare `hreflang` alternates, including `x-default` to English, and the alternates point back;
- no catalog key, placeholder or empty heading appears in the HTML;
- structured data parses as JSON-LD with the required properties of its type.

The existing checks of the three marketing pages stay, with their page list extended only by the links they gain and, on the home page, by exactly one `application/ld+json` script; every other script stays forbidden there.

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
- **Figures from one source.** A grade table or threshold is rendered from one tracked data file per standard, which names its official source. A test compares that file with the thresholds the service applies (`AqiConverter` in `server/`). Where the product's rule differs by region, a language's page shows what the product shows in that language's regions.
- **Translations** use natural everyday wording, as #2613 requires. Each page links to its six other-language versions.

## Site structure and discovery (SC-5)

- **Navigation.** Every new page has the shared header and footer in its language: home, weather by city, guides, help, about, updates, and the policy and support links of `/mobile/*` in that language. The links are rendered from the manifest: a section appears in a language only when its page exists in that language, so the tree of every intermediate pull request, and of every run, is complete in itself. The three marketing pages gain links to the Korean city index, guide index and help page. `/mobile/*` is not edited.
- **Language links.** City indexes and content pages link to the same page in the other languages. A city page links to its language's index, and each index links to the other languages' indexes.
- **Sitemap.** `sitemap.xml` is generated from the manifest and the three marketing addresses: every page with `lastmod` and its language alternates. `lastmod` is the data time for a city page and, for a content page, the time its sources last changed; it is never the build time. `robots.txt` is unchanged and already names the sitemap.
- **Structured data.** `Organization` and `WebSite` on the Korean home page (the one exception to its no-script check), `BreadcrumbList` on city, guide, help, about and updates pages, `FAQPage` on the help page. No weather-specific schema type is invented.
- **Routing.** `infra/landing/route-request.js` gains one rule in place of a page list: an address `/{lang}/{weather|guide|help|about|updates}` with an optional `/{slug}` is rewritten to its `index.html` object when it ends with a slash and redirected with `301` to the slash form, query preserved, when it does not. Every other request behaves as today, including `/ko/compare/`, `/ko/widget/`, the protected paths and unknown paths. The function stays below the CloudFront Functions size limit of 10 KB.
- **Not found.** The distribution answers a missing object with `/404.html` and status `404` (custom error responses for the origin's `403` and `404`). No path is rewritten to `200`. The runbook's precondition "`CustomErrorResponses.Quantity` is `0`" becomes "no custom error response has response code `200`". The error responses are added only after `/404.html` is public (the job's first run), not together with the routing function.
- **Owner operations** for SC-5, each with the configuration recorded before and after and the rollback named, as the [runbook](../docs/operations/landing-deploy.md) does for releases: publish the routing function; confirm that the function and a security headers policy apply to the behaviour that serves the six other language prefixes, and add behaviours only if they do not; read the cache policy of every behaviour that serves the new addresses and `sitemap.xml` and confirm that it honours the objects' `max-age=0, must-revalidate`; after the first run, add the two error responses with an error caching time of at most five minutes, then check a changed page and a missing address on the public edge.

## Hourly publication (SC-4)

- **Job.** The job runs on AWS, in the account of the landing bucket. An EventBridge schedule starts an AWS CodeBuild project every hour, at a minute away from the top of the hour. The project reads the public repository at `master` without a credential, installs the packages from the lockfile and runs the repository's commands; the logic is under `landing/` and the resource definitions under `infra/landing/site-publish/`. The project allows one build at a time, so a run does not start while the previous one runs. No GitHub workflow publishes, GitHub holds no AWS access for this job, and AWS holds no GitHub token. Reason (AK, 2026-12-13): in the two weeks to 2026-12-12 the scheduled workflows of this repository (`web-live-smoke`, `android-release`, `ios-release`) started 1 to 21 hours after their time and skipped days.
- **What a run does**, in order: build the content pages; request the cities and build their pages; read the published state; run the checks on the tree; publish; check freshness.
- **Keys the job writes**: the pages of the manifest, `sitemap.xml`, `404.html` and `site-assets/*`. The project's service role allows `PutObject` and `GetObject` on exactly these key patterns: `{lang}/weather/*`, `{lang}/guide/*`, `{lang}/help/*`, `{lang}/about/*` and `{lang}/updates/*` for the seven languages, `site-assets/*`, `sitemap.xml` and `404.html`. It allows `ListBucket` only under those prefixes, and writing its own log group. Nothing else: not `index.html`, `ko/index.html`, `ko/compare/*`, `ko/widget/*`, `landing-assets/*`, `robots.txt`, `app-ads.txt`, `ads.txt`, `mobile/*`, `og/*` or the icons. It has no delete permission and no CloudFront permission, so the job deletes nothing and creates no invalidation.
- **Access.** The role trusts only the CodeBuild service acting for this project (a condition on the project's ARN). No long-lived key exists. Pull-request CI needs no secret.
- **Published state.** The run lists the bucket under its prefixes to learn which keys exist, and reads the metadata of each (`content-sha256`, and `data-time` for a city page). A missing key is known from the listing; an access error is never read as "missing" and fails the run before anything is uploaded.
- **Unchanged files are not uploaded.** A file whose SHA-256 equals the published object's `content-sha256` is skipped. A stylesheet is uploaded only if its content-addressed key does not exist.
- **Order.** Stylesheets first, then city and content pages, then the indexes, then `404.html`, then `sitemap.xml`, so a published page, index or sitemap entry never refers to a missing file.
- **A failed upload** stops the run at that key: the later keys and the sitemap are not written, and the run fails. Every page is complete in itself, so the site stays readable; the next run compares again and uploads what differs.
- **Cache.** HTML and `sitemap.xml` are stored with `Cache-Control: public, max-age=0, must-revalidate`; `404.html` likewise; `site-assets/*` with `public, max-age=31536000, immutable`.
- **One writer per key.** Once the job is active, `sitemap.xml` belongs to it and leaves the manual release of the marketing pages. The runbook is updated in the same change.
- **Merging is publishing.** A change to the content pages, templates, stylesheet or the job's commands that is merged into `master` is published by the next run. Pull requests that touch them say so, and AK's approval of the merge is the approval of that publication. A bad change is undone by reverting the merge; every run reads `master`, so an earlier commit cannot be run again by mistake. The bucket keeps earlier versions.
- **Old versions.** The bucket is versioned. A lifecycle rule expires non-current versions under the job's key patterns after 7 days.
- **Removed pages.** The job does not delete. Removing a city or a page is a manual, owner-approved deletion after the source change. A page added by a change that is later reverted stays reachable at its address, unlinked and absent from the sitemap, until that deletion.
- **Alarms.** Two signals reach the owner by e-mail: a failed build, and no successful build for three hours. The second covers a schedule that did not start, which the job itself cannot observe.
- **Stopping.** Disabling the schedule stops new runs; published pages then stay as they are and age. A manual restore of an object is made only when no build is running.
- **Provider budget.** A city that is requested every hour costs the service one Visual Crossing call an hour when no other reader asked in that quarter of an hour: 25 records for the first call of a local day and 1 record for each later one, about 48 a day, and 49 once for a place that was never requested ([collection notes](../docs/architecture/weather-collection.md), [deployment notes](../docs/operations/visual-crossing-deploy.md)). For the 45 overseas cities that is at most about 2,200 records a day, less wherever app users already ask for the same place. The free allowance is 1,000 a day and `VC_DAILY_RECORD_LIMIT` is shared with app users, who are served stored data when it is reached. AK decided on 2026-12-13 that the plan and limit do not gate this work: the cadence stays hourly for every city, and no confirmation step precedes the first scheduled run. The 17 Korean cities read data the service already collects.
- **Activation** is an owner operation: deploy the job's resources with the schedule disabled and add the lifecycle rule; simulate the role's policy; start one build by hand and read its result on the public edge; then enable the schedule.

## WebApp host (SC-7)

- `web/index.html` gains a `<noscript>` block with the product name, one sentence about it, and links to `https://todayweather.ai/` and the Korean city index. It contains no script, no inline style, no `http-equiv` and no policy text, so the document policy of #3277 and its checks are unaffected.
- `app.todayweather.ai/robots.txt` is **not** added. A missing `robots.txt` already means that crawling is allowed, and adding the file needs a change to the uploader's allowlist, the edge function, its copy in the stack template and the live function. This narrows [#3459](https://github.com/WizardFactory/TodayWeather/issues/3459), whose text asks for the file; AK agreed on 2026-12-13, and the issue text says the same.

## Measurement and the re-review (SC-1, SC-8)

- **SC-1.** `todayweather.ai` is verified as a domain property in Google Search Console (DNS `TXT` record in Route 53) and registered in Naver Search Advisor; both show the sitemap as submitted and read. The baseline covers the 28 days before the hourly schedule is enabled, for `todayweather.ai` and `app.todayweather.ai` separately: indexed pages, impressions and clicks from the two consoles, and daily visits from the CloudFront logs. A source that has no data for the period is recorded as having none, not as zero. The coordinator reads the figures with AK's approval. Figures, account identifiers, console captures and the text of Google's answers stay in the private GTM workspace, outside this repository; the [monetization runbook](../docs/operations/monetization.md#webapp-ads-3277) names where each figure is read and its date range, and records each review as a dated one-line result, starting with the 2026-12-12 answer.
- **SC-8** has three steps in time.
  1. *Readiness record*, after SC-1 to SC-7 are merged and their owner operations are done: every sitemap address returns `200` with its content; the job ran for 14 days, and the record lists the builds per day, the failed builds, the longest gap between successful builds and the number of gaps over 90 minutes; no city page was older than six hours in that period and no alarm is open; Search Console shows city and guide pages indexed; `es`, `pt` and `fr` city pages show server text in their language, or AK decides to proceed without it; the AdSense policy center shows nothing else; the landing user manual shows the new sections. Gaps over 90 minutes are listed for AK's decision and do not block by themselves.
  2. *The request* in the AdSense console, with AK's approval when it is made.
  3. *The answer*, recorded in the runbook as a dated one-line result and on #3277.

## Verification

| Outcome | How it is shown |
| --- | --- |
| O1 pages readable without JavaScript | Checks on the built tree in `npm run test:site`; after publication, a read-only live check command (`npm run check:site-live`) that reads every sitemap address and expects `200` and the page's heading. |
| O2 city pages current | Unit tests of request, normalization, missing parts, data time and failure with recorded answers; the build history and the two alarms; the live check command reads each city page's `<time datetime>`: 90 minutes is the target it reports against and six hours is its failure. |
| O3 content in seven languages | Manifest test: every guide topic, help, about and updates page exists in seven languages with reciprocal alternates and no untranslated key. |
| O4 no ads | Built-tree check for ad scripts; the marketing page checks forbid every script except the one structured-data block; the live check command repeats the ad-script check on the public pages. |
| O5 re-review | Runbook record with dates; AdSense console state read in the browser. |
| Protected files | A test that evaluates the role's statements against every job key and every protected key, so that a wildcard cannot cover a protected key, and that the trust statement names only CodeBuild for this project; an IAM policy simulation in the activation; hashes of `app-ads.txt`, `ads.txt`, `index.html` and `mobile/*` before and after 24 runs. |
| Partial failure | Publisher tests with an in-test storage double: a failed city with a published page (kept, `lastmod` unchanged), a failed city never published (left out of index and sitemap), an answer older than the published page (kept), an upload that fails midway (run stops, sitemap not written), an access error while reading the published state (nothing uploaded). |
| Data time | Tests with recorded Korean and overseas answers, one in a zone with daylight saving: the same instant in the HTML, the sitemap and the object metadata; an invalid or future time fails the city. |
| Routing | Unit tests of the routing function for new, existing, protected and unknown paths; a live check after the owner operation. |

No test calls a provider or the live API. Live checks are read-only `GET` requests to public pages and run after the owner operations, not in pull-request CI.

## Assumptions and open points

- **Approval is not assured.** Google does not say which demand failed, and visits cannot be produced by this work.
- **#2612** delivers Spanish, Portuguese and French server text. Until then 15 city pages mix their language's labels with English server text; SC-8 checks this before the request.
- **Visual Crossing plan and limit** in production are unverified. By AK's decision of 2026-12-13 they gate nothing in this work.
- **Distribution behaviours.** Which behaviours of the landing distribution have the routing function and which headers policy is not recorded in the repository; SC-5 reads the live configuration before its owner operation.
- **CodeBuild.** That the project can read the public repository without a credential, and that its image provides Node 22, is confirmed by the first build started by hand. If the source connection needs a credential, the build's own commands clone the public repository instead. Each run depends on GitHub and the package registry being reachable; when they are not, the run fails, the published pages stay and the alarm follows.
- **Provider terms.** The pages show the same data with the same credits as the public WebApp does; no separate permission for the static form was looked up.
- **Search Console and Naver** use AK's accounts; AK approved both registrations on 2026-12-13.
