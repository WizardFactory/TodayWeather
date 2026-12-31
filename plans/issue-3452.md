# Plan: site content on `todayweather.ai` for the AdSense re-review (#3452)

Consumes: [intent](../intent/issue-3452.md), [specification](../specs/issue-3452.md), the design record and investigation under `reports/sdlc/issue-3452/` (local evidence). Tracker: [#3452](https://github.com/WizardFactory/TodayWeather/issues/3452); SC-1 to SC-8 = #3453 to #3460, SC-Air = [#3534](https://github.com/WizardFactory/TodayWeather/issues/3534). Amended on 2026-12-31: the units are delivered through the [integration plan of #3277](issue-3277.md#integration-plan), and publication is separated from merging. Facts and decisions below without another date are those of 2026-12-13.

## Repository facts that shape the split

- The landing has no build and no shared template: three hand-written pages whose header and footer are copied. Its checks (`scripts/verification/landing-page.test.mjs`) hardcode the page set and the sitemap, forbid scripts and inline styles, and require the subset font to cover all page text.
- Releases of the landing are manual ([runbook](../docs/operations/landing-deploy.md)); there is no uploader. The runbook runs `npm run test:landing` from a source archive without Git history, and the landing workflow runs it before it installs packages. The routing function rewrites two allowlisted Korean sub-pages and passes everything else to S3.
- Scheduled workflows of this repository start late: the runs of `web-live-smoke`, `android-release` and `ios-release` from 2026-11-29 to 2026-12-12 began 1 to 21 hours after their time, and some days have none (`gh run list --event schedule`, read on 2026-12-13).
- `@todayweather/core` is raw TypeScript without browser dependencies and already normalizes Korean and overseas answers. The WebApp's transport and regional unit table are not loadable in Node.
- The WebApp catalogs hold the comparison sentence, grade words, headings and all help text in seven languages.
- `tsx`, `esbuild` and `vitest` are root devDependencies; Node is 22.12 or later.
- AWS keeps the history of a CloudWatch alarm for 30 days ([alarm guide](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Alarms.html); the service's FAQ still says 14) and the build history of a CodeBuild project for one year ([quotas](https://docs.aws.amazon.com/codebuild/latest/userguide/limits.html)); read on 2026-12-13. SC-8's 14-day record is read from both.

## Decisions

The selected design is D1 to D10 of the design record, restated in the specification: one site build with a page manifest; the request built in core and shared with the WebApp; `normalizeWeather` unchanged; system fonts and `/site-assets/`; the hourly job on AWS as the only publisher of the new pages, the sitemap and `404.html`; a service role limited to those keys; the newest accepted answer of each city stored by the job, every page rendered again in every run, and the run failing on six-hour staleness; one routing rule and a `404` error response; no analytics script on new pages; a `<noscript>` block and no `robots.txt` on the WebApp host.

Decisions taken here:

- **Amendment of 2026-12-31.** Four points of D1 to D10 change; the rest stands.
  - The site adds `airProvider` to the shared request and prints air only from the source it named.
  - The job stores permitted weather fields instead of the whole answer, and no air.
  - The links on the marketing pages are added when the release is packaged, so their code can merge before OP-5.
  - The sitemap gives no `lastmod` for city indexes.
- **Language of the site build.** TypeScript run by `tsx`, so it can import `@todayweather/core` and the WebApp catalogs. `npm run test:site` runs everything this work adds: the unit tests under `landing/site/` (`vitest`), the template tests and the built-tree checks (`node --test`). The landing workflow runs it on every change under `landing/`, `infra/landing/` or to those test files. `npm run test:landing` is not changed in what it needs: no installed package and no Git history.
- **Content sources** are typed data modules (blocks: heading, paragraph, list, table, link), one per page and language. No Markdown dependency and no HTML in content.
- **`lastmod` of a content page** is the commit time of the last change to its sources (`git log`); for the updates page it is the later of that and the date of the newest final tag it lists. The hourly job and the landing workflow read the full history and the tags. A build without history fails; it does not fall back to the current time. City indexes carry no `lastmod`: a city can leave or rejoin one without a commit. The three marketing addresses carry no `lastmod` in the sitemap: their public version changes only with a manual release, which the build does not see.
- **Update list** comes from the final `android/vX.Y.Z` and `ios/vX.Y.Z` tags at build time; the tag list is an input of the build function, so tests pass their own.
- **The job's resources** are one CloudFormation template under `infra/landing/site-publish/`, as `infra/web/static/stack.json` is for the WebApp. The project's build specification is inline in the template and only clones the repository and calls its commands, so the commands themselves stay in `package.json`.
- **Manual and PDF.** The landing user manual (`docs/user/landing/manual.json`, its screenshots and `manual.pdf`) gains the new sections with screenshots of the public pages for S1, S2, S3 and S5. It is updated in SC-8's readiness step, when the pages are public, and its PDF is rendered and read page by page. Before that, every pull request that adds or changes a page includes screenshots of the built page at phone and desktop width, light and dark.

## User scenarios

| ID | User and goal | Steps | Expected | Failure path | Outcome · shown by |
| --- | --- | --- | --- | --- | --- |
| S1 | A crawler or reviewer without JavaScript judges the site | After OP-6 (the marketing pages are released with their links): open `/` → Korean city index → Seoul page → guide index → a guide | Every page answers `200` and its text is in the HTML; each is reached within three links | A broken link or a page with empty content fails the built-tree checks, and nothing is published | O1 · tree checks (SC-5a, SC-5b, SC-5c); live check command after OP-6; manual screenshots (SC-8) |
| S2 | A reader in Tokyo arrives from search on the Tokyo page | Read the current temperature and the comparison with yesterday → check the data time → follow the WebApp link | Japanese labels, values in °C, a data time at most 90 minutes old, the WebApp opens Tokyo | If yesterday's temperature is missing the sentence is absent, with no placeholder | O2 · page and data-time tests (SC-2, SC-3); live check command; the link compared with a fixture in SC-3 and opened in a browser in OP-API |
| S3 | A Spanish-speaking reader wants to know what the air grades mean | Open the fine-dust guide in Spanish → switch to Portuguese → open help | The same guide in each language, thresholds with their official source, alternates that point back | A missing translation fails the manifest test before merge | O3 · manifest and data tests (SC-6a, SC-6b); the language switch followed in a browser (SC-6b) |
| S4 | A reader opens a city whose provider failed this hour | The run renders the city's page from its stored answer → the reader opens it | The page with the earlier weather and its own data time, in the current template | After six hours without a new page the run fails and the owner gets the alarm e-mail; a job that stops running raises the second alarm | O2 · stored-answer and freshness tests (SC-4); both alarms received in OP-5 |
| S5 | A reader follows a wrong address | Open `/en/weather/nowhere/` | Status `404` and the not-found page with links to the city indexes | — | O1 · function tests (SC-5b); after the error responses are added in OP-5, a runbook request for a missing address, repeated in the runbook's check after a release |
| S6 | A change to a template breaks a page and is merged | The next run builds and checks the tree | The check fails, nothing is uploaded, the published site is unchanged, the run fails and the alarm is sent | The owner reverts the merge; the following run publishes the previous content again | O1 · publisher test "validation failure uploads nothing" (SC-4) |
| S7 | A reader without JavaScript opens the WebApp | Open `app.todayweather.ai` → follow the link to the city index | The product sentence and both links; after OP-5 the Korean city index opens | While the index is missing, a WebApp upload with the link is refused. The link that is already public is repaired by OP-5, or earlier by an approved release without it | O1 · Web CI (SC-7); refusal tests (SC-7b); public check in OP-7 |
| S8 | AK decides whether to request the re-review | Read the readiness record in the runbook | Each item with its date and result; the request is made only after AK approves | An unmet item (for example English server text on Spanish pages) is listed for AK's decision | O4, O5 · readiness record (SC-8), including the ad-script check on the public pages |
| S9 | The builder of an SC task starts from this contract | Read the task's row and detail in this plan → read the specification sections it names | Every rule the task needs is in the specification; the contract passed the independent design review and the repository's document checks | A missing or contradictory rule goes back to this contract as a change of the specification before code is written | Contract criteria AC1, AC3, AC4 of the intent · design review record; document and artifact checks of this pull request |

## Tasks and PR map

Four pull requests of the split of 2026-12-13 are on `master`: C (#3461), SC-5a (#3462), SC-7 (#3463) and the documentation of SC-1 (#3476). In that split every task had its own pull request to `master`, in the order C → SC-5a → SC-2 → SC-3 → SC-4 with SC-6a → SC-6b beside it, and SC-5c could merge only after OP-5. With one pull request to `master` that order is a cycle: OP-5 needs the job's code on `master`, that code arrives only with the final pull request, and the final pull request would wait for SC-5c. The table below replaces it. SC-5c merges with its links switched to packaging time, and OP-5 guards the promotion instead of the merge.

Each row is one pull request and one SDLC task with its own brief. Every unit from INT-0 to SC-8a goes to `integration/3277-web-ads`; only INT-F goes to `master`, where it stops at pre-merge. A unit starts when everything in its "Depends on" column is merged and checked there ([protocol](issue-3277.md#branch-and-review-protocol)).

| Unit | Tracker | Depends on | Result and what shows it |
| --- | --- | --- | --- |
| INT-0 | #3277, #3452 | — | This contract in six documents. Links, graph, tracker mapping, independent design review |
| SC-Air | [#3534](https://github.com/WizardFactory/TodayWeather/issues/3534) | INT-0 | One selectable air source in server1. No unintended lookup, requests without the parameter unchanged |
| SC-6a | #3458 | INT-0 | Help, about and updates in seven languages, guides in Korean and English. The five open guide languages are listed by a test |
| SC-7b | #3459 | INT-0 | Upload guard for the WebApp's link to the city index. A refused upload writes nothing |
| SC-2 | #3454 | SC-Air | Seoul, Busan and Daegu from server fixture to HTML. Weather-only storage, WebApp request unchanged |
| SC-3 | #3455 | SC-2 | All 62 cities with languages, units and time zones |
| SC-6b | #3458 | SC-6a | The other five guide languages: 56 guides with reciprocal links |
| SC-5b | #3457 | SC-3, SC-6b | Routing rule, sitemap of 156 addresses, structured data. Protected paths unchanged |
| SC-4 | #3456 | SC-5b | Publisher, job template with a disabled schedule, live check, sitemap handover. Fault tests |
| SC-5c | #3457 | SC-4, SC-7b | Linked marketing package and its guard. Preview works offline, an early promotion is refused |
| SC-8a | #3460 | SC-5c | Launch and readiness checklists, rehearsed offline. Production results stay empty |
| INT-F | #3277 | SC-8a | The [final checkpoint](issue-3277.md#final-pre-merge-checkpoint) on the combined tree |

**Order.** After INT-0, SC-Air, SC-6a and SC-7b can run beside each other. The longest chain is SC-Air → SC-2 → SC-3 → SC-5b → SC-4 → SC-5c → SC-8a → INT-F. SC-5b also waits for SC-6b, because its sitemap covers every guide, and SC-5c also waits for the target check of SC-7b. No unit depends on an owner operation.

**Tracker.** AK approved the execution and the tracker edits on 2026-12-31. #3534 exists as a child of #3452. The texts of #3277, #3452, #3454, #3456, #3457, #3459 and #3460 were aligned the same day:

| Issue | What its text now says |
| --- | --- |
| #3454 | The request equals the WebApp's after its last parameter is removed. PM values appear only from a checked source |
| #3456 | The state holds permitted weather without air. The sitemap changes owner with the merge into `master` |
| #3457 | OP-5 guards the promotion of the links, not the merge of SC-5c. City indexes have no `lastmod` |
| #3459 | The upload guard (SC-7b) is part of the issue. The live smoke refers to the version that is public |
| #3460 | SC-8a is offline preparation. Dates, screenshots and the PDF follow the launch |

The live runs in #3454 and #3455 remain criteria of those issues and are met in OP-API. An issue closes when its own criteria are met, not when its pull request merges.

**Files with more than one writer.** They change one unit after the other, each on the merged state of the one before, with the site and web checks rerun:

| File or area | Order and owner |
| --- | --- |
| `.github/workflows/landing.yml` path lists and their check in `landing-site.test.mjs` | SC-6a (content and threshold source), SC-7b (its guard), SC-4 (publisher and template tests), then SC-5c (packaging) |
| `landing/site/cities/page.ts`, `answer.ts` | SC-2, SC-3, then SC-4 (`data-request` and the floor) |
| `landing/site/pages.ts`, catalogs, manifest | SC-2, SC-3 and SC-6a, SC-6b one at a time; SC-5b reads the joined result |
| City list and the request in core | SC-2, extended by SC-3 |
| Target check and activation record | Written by SC-7b, used by SC-5c |
| Landing runbook | SC-5b, SC-4 (sitemap leaves the manual release, activation mode, withdrawal), then SC-5c (packaging and restore) |

Each unit brings a passing and a failing fixture, screenshots when a page changes, and the documents of any contract it changes.

### SC-Air · One selectable air source in server1

Contract: [air selection](../specs/issue-3452.md#air-selection-and-publication-rights). Budgets and storage: [provider policy](../docs/operations/air-provider-policy.md). Code stays under `server/`; documents, diagrams and the existing offline workflow change where needed.

**Entry guards** (read in the source at `a20242170`; both belong in the builder's brief and need a test of their own):

- **The shared gateway handler serves several versions.** `weather()` in [`gateway.js`](../server/routes/gateway.js) answers the unversioned address, v000901, v000902 and v000903. The selector is read only when `version === 'v000903'`; for the others the parameter stays an unknown query field as today. The check runs on `req.originalUrl` before `buildQuery` and before the geocoder is called.
- **The logging of the direct routes fails first.** `router.use(timestamp)` in [`v000903/index.js`](../server/routes/v000903/index.js) (line 16) calls `decodeURI(req.originalUrl)` before `/kma` and `/dsf/coord` are reached, and the shared [v000902 DSF route](../server/routes/v000902/route.dsf.coord.v000902.js) does it again (line 15). With `airProvider=%ZZ` the `URIError` ends the request with `500` before a handler could check anything. The selector check therefore has to run ahead of that logging for these two v000903 paths. The logging itself is not changed, so an unrelated malformed parameter keeps its present result. The expected answer is `400` with `no-store`. Test it through the mounted router, not by calling the handler, and show that the older mounts answer as before.

**Work:**

- One parser and one policy type (`auto`, `none`, one provider) under `server/lib/air/`, used by the gateway and by both direct routes. The policy passes through the v000903 DSF wrapper into the shared handler; v000902 on its own is unchanged. The order of the KMA middleware stays.
- Selection in the Korean and the overseas path, including the cache and the calls in progress of `server/lib/AQI/airFallback.js`. The assembly drops what an explicit selection must not show: history, ranked summaries, forecast rows, flags, retry hints. A disabled external adapter cannot reserve or spend anything.
- In the gateway the policy is still known after `fetchBackend`: no `airForecastAvailable`, the pollen flag kept, no `maxAge`. Errors about the selector have `no-store` too.
- Documents: mobile API, weather collection and provider policy with their Archify sources and regenerated HTML, checked as artifact, in a browser and visually.

**Checks:** `npm --prefix server run test:offline` with the packages the workflow installs, in both runtimes that the offline CI uses.

- Input: absent, each name, empty, repeated plainly and percent-encoded, undecodable, unknown; through the gateway and directly, with v000901, v000902, the unversioned address and a widget route as controls. `clientNote=%ZZ` alone and beside `airProvider=none` gives the same treatment of that parameter as the baseline, through the gateway and on each mounted direct route.
- Result: success, no station, stale, timeout, another source, quota refused, cached success, cached failure, late completion.
- Interleaving: two selections and an automatic request in one location cell, in both database modes. The test asserts separate keys, the number of provider calls, one completion per request and the exact fields.
- Assembly: overseas forecast switched on and off, with pollen supported; the final HTTP headers; the fixtures of the apps and widgets unchanged.
- No live provider, database or `/gather/*` call. SC-Air hands small synthetic answers to SC-2. The behaviour of the public edge is proven in OP-API, not here.

### SC-5a · Site build foundation (merged in #3462)

- Adds `landing/site/`: `build.ts` (content build and manifest), `templates/` (shell, city index, not found), `styles/site.css` (tokens, system fonts, dark mode, phone and desktop), `catalogs/` for navigation and footer text in seven languages. The output directory is ignored and outside `landing/`, because the marketing check collects every `index.html` under `landing/`; `npm run test:landing` is run after a site build to show it. The manifest module is this task's; later tasks add page kinds through it and do not keep lists of their own. Navigation is rendered from the manifest, so the tree is complete with whatever pages exist.
- Root `package.json` gains `build:site` and `test:site`; `test:landing` is unchanged. `test:site` runs the unit tests with its own configuration, `landing/site/vitest.config.ts` (include `landing/site/**/*.test.ts`); the root `vitest.config.ts`, which includes only `packages/*/test` and `web/test`, is unchanged, so the web workflow runs what it ran. `.github/workflows/landing.yml` installs the packages before the site check, fetches the full history and the tags, runs both commands, and adds `packages/weather-core/**`, `web/src/i18n/**`, `web/src/locale.ts` and `scripts/verification/landing-site.test.mjs` to its paths.
- Adds `scripts/verification/landing-site.test.mjs`: the built-tree checks of the specification except reachability from `/`, reading the manifest; and a check of the workflow file: its pull-request and push path lists are equal and contain every input of the site tests. A task that adds an input adds it to the list and to this check.
- Keeps intact: the three marketing pages and `landing-page.test.mjs`, the subset font, `/landing-assets/`, the runbook's offline check.
- Checks: `npm run test:site` and `npm run test:landing` pass, the second also in a source archive without history; the build run twice gives identical bytes; a test with a page that contains a `<script>` or a dead link fails the tree check.
- Screenshots of the shell and an index page.

### SC-2 · City page generator

- Core: `weatherRequest({lat, lon, airUnit, airProvider?})` returns path and query, with `airProvider` last and only when given; `regionalUnits(country)` holds the unit table. `web/src/direct-api.ts` and `web/src/locale.ts` call them; WebApp behaviour and tests are unchanged.
- `landing/site/cities.json` with three cities. `landing/site/cities/`: `fetch.ts` (headers, timeout, retry, size and type limits, four at a time), `time.ts` (data time to an instant in the city's zone), `answer.ts` (reads and normalizes an answer and decides whether it is accepted against a stored answer given with the request it answers; every thrown error becomes that city's failure), `page.ts` (sections, missing parts, comparison sentence, sources, WebApp link), and synthetic or permitted fixtures under the tests. The site policy gives `none` for every city in this release. Tests of the air section use a synthetic permission that is not part of the policy. `projectCity` checks `airSelection` and hands air to the renderer; `storedWeather` lets only permitted weather fields through.
- Tests first (vitest): for `seoul` the request without its last pair equals the WebApp's byte for byte, and the WebApp's has no `airProvider`; a page from a complete Korean fixture contains the current values, yesterday's comparison, at least 24 hours of rows with its mixed one-hour and three-hour steps as they are, at least seven days, both PM values with source and credit, and the data time; a fixture with fewer rows prints those it has; a sentinel current temperature, and an answer on which `normalizeWeather` throws, each yield a named failure of that city while the other cities are built; a missing yesterday leaves the sentence out; no number is printed for a null value; the data time of a Korean answer gives the same instant in `<time data-weather datetime>` and the manifest; a data time that is absent, unparseable or more than ten minutes ahead fails the city; an answer earlier than the one given as stored is not used; a stored answer with another identity or an ended permission is ignored; without a result of the named source, and when a stored answer is used, the page has no air; an answer without a matching `airSelection` is refused; the stored bytes contain no field outside the list.
- City indexes take `lastmod: null`, which the merged SC-5a code still rejects. SC-2 changes `validatePage` in `landing/site/manifest.ts` and the `lastmod` argument of `cityIndexPage` in `landing/site/templates/city-index.ts`, with `manifest.test.ts`, `build.test.ts` and `check-tree.test.ts`. A city index with a date fails, and so does any other dated page without one.
- Each city page has `data-air-source`, and the tree check compares it with the air section.
- Web CI runs because core and WebApp files change.
- Before the merge, fixtures from SC-Air stand in for the service. The recorded live run for the three cities (read-only `GET`, with each page's data time) is part of OP-API, once the server that knows the parameter is deployed.

### SC-3 · All cities and languages

- `cities.json` with 62 entries; coordinates from the catalog or the research record. City-page catalogs in seven languages, reusing WebApp keys where the wording exists.
- Tests: the shipped policy gives `none` for all 62 cities and no built page has an air section; counts per language; `Accept-Language` per city; one recorded answer per language renders with labels of that language and no key in the HTML; °F for a United States city and °C for a German one; an overseas answer without air leaves the section out; overseas rows are printed through 24 hours after the data time; the data time of a city in a daylight-saving zone; the Visual Crossing credit on an overseas page and none on a Korean one.
- The recorded live run for all cities, with the WebApp link of one city opened in a browser, is part of OP-API. Its Visual Crossing cost is one run (at most 49 records per new overseas point).

### SC-6a, SC-6b · Content

- `landing/site/content/<lang>/`: guides, about, updates; help rendered from the WebApp catalogs. `landing/site/data/` holds one file per standard with its official source.
- The about page says, in each language, that air is shown only when its source supplied it and may be shown, and explains the credits and official warnings. Its links to the sources are checked in all seven languages.
- SC-6a adds `server/lib/aqi.converter.js`, which the threshold test reads, to the landing workflow's two path lists and to the workflow check, so a change to the service's thresholds alone runs the comparison.
- Tests: every topic and page in seven languages (SC-6b completes the set; SC-6a asserts Korean and English and lists the pending languages explicitly, so the gap is visible and closes with SC-6b); reciprocal alternates; no key or placeholder; grade tables equal the data files; the data files equal the service thresholds; the updates page lists the final tags of a tag list that also holds candidate tags, newest first, and none of the candidates; with no change to a source file, a final tag later than the page's `lastmod` adds an entry and moves `lastmod` to the tag's date; a final tag earlier than that `lastmod` adds an entry and leaves it, both when the tag is older than the sources' last change and when it is newer than that change but older than the newest tag already listed. The tag list and the change times are given to the build as data.
- Each guide cites its official sources. Translations are reviewed against #2613's wording rule by a reader pass per language; findings are fixed before review. SC-6b follows the language links of one guide in a browser.

### SC-5b · Routing and discovery

- `infra/landing/route-request.js`: the pattern rule; `landing-edge.test.mjs` covers new, existing, protected and unknown paths and the function's size.
- Sitemap generation: the manifest pages with alternates and `lastmod`, city indexes without `lastmod`, the three marketing addresses with their address only, and no not-found page. The check on the complete fixture asserts exactly 156 distinct addresses. It fails for a dated page without `lastmod`, for a city index or a marketing address with one, and for an entry of the not-found page. A city without usable weather has neither an index link nor an entry. Structured data of the generated pages. This task does not edit the three marketing pages or `landing-page.test.mjs`.
- The not-found page declares `noindex`.
- Architecture: a new `docs/architecture/landing-site.md` (host, bucket prefixes, routing function, protected paths, generated pages, error responses), linked from the architecture index, with its Archify JSON and the HTML regenerated by the Archify skill and checked as artifact, in a browser and visually. The routing change is a route contract change, so the document is part of this pull request, not a later one.
- `specs/landing.md` URL contract, `landing/README.md`, and the runbook precondition on error responses.

### SC-5c · Links from the marketing pages

- The transform of [link promotion](../specs/issue-3452.md#link-promotion): links to `/ko/weather/`, `/ko/guide/` and `/ko/help/` on the three marketing pages, and the one `application/ld+json` block on the Korean home page. The checked-in HTML keeps no such link. Preview and package use the same transform; the package without links is kept for recovery.
- `landing-page.test.mjs` is changed by this task only and checks both forms, without packages or history. Its `siteRoutes` map (the three files, their canonical addresses and the sitemap comparison) stays as it is. The three linked addresses without a file, and the one structured-data block, are accepted in the linked form only; every other script stays rejected.
- `scripts/landing-font-subset.py` reads the linked form as well as the checked-in HTML, so one font serves both packages of a commit. SC-5c is the only unit that writes `/landing-assets/*`. Tests build the font twice, compare the assets of both packages byte by byte, check the glyphs of both forms and refuse an existing asset key with other bytes.
- `landing-site.test.mjs`: each of the three linked addresses is a page of the built tree, and every page of the sitemap is reachable from the linked home page within three links. Screenshots of the three marketing pages in the linked form.
- The runbook's packaging and copy steps become commands with checks. They verify the commit, the activation record, the package digest and the targets, with the record format and the target check of SC-7b, when packaging and again immediately before the upload. The list of allowed keys and the checks of a rollback stay; `sitemap.xml` is in neither.
- SC-5c also owns the rollback section of the landing runbook. Restoring an earlier object version goes through the [restore check](../specs/issue-3452.md#link-promotion), and packaging confirms that the commit is in the first-parent history of `master` and that a rebuilt package has the approved digest.
- Tests: changed bytes, a missing record, a target that disappears after packaging, a key outside the list, a clean package of the integration branch and a linked object version with a missing target each end without a write. The new scripts and tests are added to both path lists of the landing workflow and to its check.
- The merge needs no public page. The links become public with OP-6.

### SC-4 · Hourly publication

- `landing/site/publish.ts` stores permitted weather only and checks permission and request identity before it uses a stored answer. Tests show that a page rendered after a miss has no earlier air.
- SC-4 adds `data-request` to the city page and its tree check, and computes each city's [floor](../specs/issue-3452.md#data-time) from the stored answer and the published page. It hands the floor to the acceptance check of SC-2 in place of the stored time alone. The page is read with the access the job already has. The tests cover every case of the specification's "No step back in time" row, offline and with in-test stores.
- SC-4 owns the runbook section and the read-only operator check for the [storage limit](../specs/issue-3452.md#storage-limit-of-private-weather). Its synthetic cases are an expired answer with a failed refresh, an expired answer of a removed city with a kept version, and a source without a known expiry. The operator removes the copies. No role is added or widened.
- SC-4 owns the job's part of [withdrawing air](../specs/issue-3452.md#withdrawing-air), its section in the runbook and the synthetic case with old HTML and a failed request. The rehearsal uses the in-test stores and covers a replacement, a withdrawn object, a step that fails and a refused restore. It adds no delete permission.
- SC-4 also owns the [activation and rolling mode](../specs/issue-3452.md#hourly-publication-sc-4) in the template. The template test runs the inline check against a local Git fixture and asserts that a refused commit reaches neither `npm ci` nor a store.
- The publisher's run: read the stored answers and the published objects (listings, metadata, then the bytes of the city pages), check air and permissions, choose each city's answer against its floor, render and check the whole tree, write in the specified order with content type, cache header and `content-sha256`, stop at a failed write, check freshness, and write the run summary last in every outcome. It takes its two stores as inputs; tests use in-test doubles and cover every case of the specification's "Stored answers and failure" row, the set of keys written, the skip of unchanged files, the order, and the refusal of any key outside the job's patterns.
- `infra/landing/site-publish/stack.json`: the CodeBuild project (one build at a time), its service role, the private state bucket with the 35-day expiry of run summaries, a schedule group with the hourly schedule as its only member (created disabled) and the schedule's role, trusted for that group's ARN and the account and able to start only this project, the two alarms and their notification topic. The project has no source connection (`NO_SOURCE`); its build specification is inline in the template: clone the public repository's `master` over HTTPS with full history and tags, then `npm ci --ignore-scripts` and the publishing command (`npm run publish:site`) from the checkout. No `buildspec.yml` file is added. `scripts/verification/landing-site-publish.test.mjs` reads the template: the job role's statements are evaluated against every job key and every protected key; its trust names only CodeBuild with the project's ARN condition; the schedule's role allows `StartBuild` on this project only and its trust has the group ARN and account conditions; the inline build specification names this repository's public address and `master`, fetches history and tags, and calls only the repository's commands; no statement allows a delete or a CloudFront action.
- `landing/site/check-live.ts` as `npm run check:site-live`: read-only `GET` of every expected address (the manifest of the sources and the 62 cities of the city list): `200`, content type, heading, and each city page's `<time data-weather datetime>`; it compares the public sitemap with the set of sitemap addresses from the generator's own function (manifest pages other than the not-found page, plus the three marketing addresses), reads every listed address, requests nothing outside `https://todayweather.ai/` (such a sitemap address is a failure) and judges the first response without following redirects; it reports pages over 90 minutes and fails on a missing or unexpected sitemap address, a status other than `200` on an expected page or a listed address, a page over six hours or an ad script. `/404.html` is one of the expected addresses (`200`, heading, `noindex`) and is outside the sitemap comparison. It requests no missing address: that status is a runbook request, `403` before the error responses are added and `404` after (OP-5). It is run by hand in the owner operations and for SC-8, never in CI.
- `test:site` includes this task's unit and template tests, and the landing workflow's paths cover them, so a change to the publisher, the template or a test alone runs them in pull-request CI.
- No GitHub workflow is added for publication and no repository variable or secret is needed.
- Documents: runbook (`sitemap.xml` leaves the backup, packaging, upload, invalidation and rollback of the manual release with this change, before the first publishing build; the handover check made before that build: no manual release or rollback begun under the earlier procedure is open, a bundle packaged earlier is not uploaded again, and a rollback to an earlier release restores the three documents and leaves `sitemap.xml` alone; activation, alarms, stopping, repeating a run as a new build, rollback, removal of a page, and the check after a manual release: a missing address answers `403` before the error responses exist and `404` with the not-found page after), `specs/landing.md`, the service overview, `docs/architecture/landing-site.md` and its Archify diagram extended with the job (JSON, regenerated HTML, artifact, browser and visual checks), `docs/development/ci-tiers.md` (the job is an operations job outside CI).

### SC-7, SC-7b · WebApp link

- SC-7 (merged in #3463): `web/index.html` and a test that the built document contains the block and that the document policy checks still pass.
- The block is public before its target. Read on 2026-12-31: the WebApp links to the Korean city index, the index answers `403`, and the public sitemap lists the three marketing pages only. SC-7b reads this again; OP-5 repairs it.
- SC-7b writes the activation record's format and the target check of [link promotion](../specs/issue-3452.md#link-promotion) under `scripts/`, and puts them with their tests into both path lists of `.github/workflows/landing.yml` and into the workflow check. `web.yml` already covers `scripts/**`.
- Guarded path: `.github/workflows/web-release.yml` takes the optional `site_activation_json`, stores the checked record with the candidate and compares it after the approval. The live check runs after that and before the private snapshot. Manual path and last step of the guarded one: `scripts/deploy-web-static.mjs --execute --site-activation <file>` checks again before the first public write.
- Provenance: the manual `--execute` uses the run and artifact checks of `scripts/web-release-guard.mjs`, separated there from its Release and environment checks, and writes the [receipt](../specs/issue-3452.md#link-promotion) that a later rollback needs. A receipt without a matching approval, or with other bytes, is refused in a test. The offline plan stays without network access.
- Restore: SC-7b adds the check for snapshot bytes and changes the two procedures that copy them, [release automation](../docs/operations/github-releases.md) and the [static hosting runbook](../infra/web/static/README.md). The latter also stops allowing local builds for publication. SC-7b proposes the recovery version without the link for AK's approval and rehearses its restore offline.
- Without `--execute` the command stays an offline plan. An artifact without the link needs no record and keeps every other check.
- Tests: the plan works without record and network. A missing, malformed, future or replaced record, a redirect, a `200` with other content, `403`, a timeout, an artifact changed after approval, a clean artifact of the integration branch, a `workflow_dispatch` artifact, an expired artifact without a receipt, a snapshot with a wrong checksum and a linked snapshot with a missing target each end with no public write. A valid promotion and a recovery without the link pass. The refusal of a withdrawn record by the approver is rehearsed with the runbook, because no test can see the private log.
- If the public link has to go before OP-5, an approved ad-free artifact without it is released. A released bundle is never edited.

### SC-1, SC-8 · Records

- SC-1: the documentation is merged (#3476). Still open: the [baseline](../specs/issue-3452.md#measurement-and-the-re-review-sc-1-sc-8) of 28 days for both hosts, collected with approval before OP-5 enables the schedule and stored with console captures in the private GTM workspace; a source without data is recorded as such. If the date of OP-5 moves, the period moves with it. Both consoles are read back for the submitted sitemap.
- SC-8a: the empty readiness section in `docs/operations/monetization.md`, the launch checklist in `docs/operations/landing-deploy.md` and the list of captures for the manual. Entries: addresses, pages without JavaScript, credits and permissions, data times, alarms and builds, manual restores, protected hashes, languages, indexing, approvals and Google's answer. A rehearsal with invented observations shows that a missing entry stays open. One case has a missing city with an approved exception and leaves the activation record, `rolling` mode and OP-6 pending. The checklist has an entry for each storage deadline with its evidence. No production date, screenshot or answer is filled in.
- SC-8 after the launch, first change: the readiness record and the landing user manual with its PDF. The record's 14-day part is read, not computed: the history of the two alarms, the project's list of builds and the output of the live check on the day of the record, with the cause of each failed build named from its log and run summary. The alarms and builds show how the job ran; the live check shows the pages on that day. No tool is added for it. After OP-8, a second small change records Google's answer as a dated one-line result. The text of the answer stays private. Both changes are separate pull requests, made when the evidence exists.

## Owner operations (AK)

Each needs AK's approval when it is taken; none is done by a pull request. The sequence from OP-API on starts only after AK has merged INT-F and the release checks of that commit have passed. The deployed configuration is read, not concluded from Git. Each operation records revision, time, result and the state to return to.

| # | Operation | For | When |
| --- | --- | --- | --- |
| OP-1 | Search Console domain property: DNS `TXT` record in Route 53, sitemap submission | SC-1 | Approved by AK on 2026-12-13. Read the submission status again for SC-1 |
| OP-2 | Naver Search Advisor registration with AK's Naver account | SC-1 | Approved by AK on 2026-12-13. Read the submission status again for SC-1 |
| OP-3 | Withdrawn: AK decided on 2026-12-13 that the Visual Crossing plan and limit do not gate this work | — | — |
| OP-API | Record the permission for weather of each source, and for its storage with the expiry and the way it is enforced on every copy. Weather without the latter is not stored. Then confirm that the site policy is `none` for every city. Deploy the server1 version with the selector. Find the gateway that is really in use and prove the parameter on the public edge ([item 6 of the contract](../specs/issue-3452.md#air-selection-and-publication-rights)), for Korea and overseas. Then the recorded runs for three and for all 62 cities, and one WebApp link opened in a browser | SC-Air, SC-2, SC-3 | After the merge into `master`, before any publishing build |
| OP-4 | Landing distribution: publish the routing function; read function, headers policy and cache policy on every behaviour that serves the new prefixes and `sitemap.xml`; add behaviours only if needed | SC-5b | After OP-API, before OP-5 |
| OP-5 | Deploy the job's template in mode `activation` with the schedule disabled, the approved commit set and AK's e-mail subscribed; add the lifecycle rule; simulate the role's policy; receive the no-success alarm (about three hours after the deployment) and the failed-build alarm (a build started with a build specification that only fails); make the runbook's handover check for `sitemap.xml`; start a normal build and run the live check, which includes `/404.html` at its own address (`200`): all 62 cities public, or a further build, or AK's approval of named exceptions for a trial; then add the two `404` error responses and request a missing address (`404` with the not-found page) and `/404.html` itself (`200`); enable the schedule, read the first build the schedule started, write the activation record from the first successful one, then, once that record is accepted, review the commits merged since and set the mode to `rolling` | SC-4 | After OP-4 and after SC-1's baseline is collected. AK names the approved commit before the template is deployed. Every publishing build of this step checks it before it runs repository code or writes |
| OP-6 | Manual landing release of the marketing pages in their linked form | SC-5c | After OP-5, with its activation record. The three targets are checked when packaging, immediately before the upload and once after it |
| OP-7 | Open the public WebApp without JavaScript, follow the link, run the live smoke. Upload only if the public version needs it: an approved ad-free artifact of a `master` push, with its commit checked | SC-7, SC-7b | After OP-5 |
| OP-8 | AdSense re-review request | SC-8 | After SC-8's readiness record is merged |

**OP-API stops the sequence** when the gateway does not acknowledge the selection, accepts a malformed or repeated selector, or caches an explicit answer, or when a permission for the weather to be published is missing. The record holds counts, causes, data times and header observations, not raw answers. If the gateway in use is outside this repository and has to change, that is work of its own with its own approval.

**Acceptance after the launch.** These figures measure different things and do not replace each other:

| Issue | Evidence |
| --- | --- |
| #3456 | 24 scheduled builds in a row succeed, and a check after them finds no city older than 90 minutes. Hashes of the protected files are equal before and after 24 runs without a manual release; OP-6 restarts that window |
| #3452 | On three different days, all 62 cities are at most 90 minutes old |
| #3460 | 14 days of alarms and builds, with the checks of the readiness record |
| Every run | A city older than six hours fails the run and raises the alarm |

A city that AK accepted as an exception in OP-5 stays listed as unmet for these criteria. The exception allows a [trial](../specs/issue-3452.md#hourly-publication-sc-4) only. OP-5 is complete, and OP-6 and linked uploads can start, when all 62 cities are public and a scheduled build has succeeded.

**Before OP-8**, #3453 to #3459 and #3534 have met their criteria and the [readiness record](../specs/issue-3452.md#measurement-and-the-re-review-sc-1-sc-8) is merged, with the server text of the `es`, `pt` and `fr` pages checked or AK's decision to go on without it. The time of the request and later the dated answer are recorded. Only an approval opens O2 and O3 of #3277. A second refusal is recorded with its stated reason and with what changed since the first. #3452 closes when its children are closed and its outcomes hold.

## Coverage

| Requirement | Task | Check |
| --- | --- | --- |
| Page set, addresses, manifest, navigation from the manifest | SC-5a | Built-tree checks |
| Landing workflow, its path lists and the two check commands | SC-5a, SC-6a | Workflow run; workflow check; `test:landing` in a source archive |
| Air of one named source, unchanged answers without the parameter, nothing stored without permission | SC-Air, SC-2, SC-4, OP-API | Selection, key and assembly tests; stored fields; the public edge and permissions in OP-API |
| Request equal to the WebApp's except the last parameter, limits | SC-2 | Request tests |
| Page content, missing parts, hourly rows as given, sources | SC-2, SC-3 | Page tests with recorded answers |
| `none` in every city, no public page with air that is not permitted | SC-2, SC-3, SC-4 | Policy test, `data-air-source` check, synthetic withdrawal and restore |
| Approved commit in activation, rolling mode only afterwards | SC-4, OP-5 | Template tests, build log and activation record |
| Data time | SC-2, SC-3, SC-4 | Time tests; stored answer and sitemap in publisher tests |
| 62 cities, language, units, formats | SC-3 | City list and rendering tests |
| Guides, help, about, updates (final tags) in seven languages | SC-6a, SC-6b | Manifest, data and tag tests |
| Structured data, routing rule, architecture document | SC-5b, OP-4 | Tree checks, function tests, Archify checks; in OP-4 the recorded configuration of the behaviours and the runbook's requests for the existing addresses |
| Generated sitemap | SC-5b, SC-4, OP-5 | Sitemap check on the built tree (exact set of addresses, `lastmod` by kind of page, no not-found page); the live check's sitemap comparison after the first publishing build |
| Marketing page links, reachability from `/`, one font and asset set per commit | SC-5c, OP-6 | `test:landing` in a source archive for both forms, byte comparison of the assets, tree checks, refusal tests, public check after the release |
| Not found | SC-5a, SC-5b, SC-4, OP-5 | Tree checks (`noindex` on the page, no sitemap entry); function tests for unknown paths; live check (`/404.html` at its own address answers `200`); runbook requests after the error responses are added (a missing address answers `404` with the page's heading), repeated in the check after a release |
| Storage limit of private weather, also for stale answers and removed cities | SC-4, OP-API | Synthetic expiry cases, operator listing before each deadline |
| No step back in time, with or without a private copy | SC-4 | Publisher tests with a published page, metadata and identity cases |
| Stored answers, city without an answer, earlier answer, template change, failed write and the following run | SC-4 | Publisher tests |
| Publishing keys, order, content type, skip, cache, freshness, run summary | SC-4 | Publisher tests |
| Job, schedule and their roles, alarms | SC-4, OP-5 | Template tests; both alarms received; the first scheduled build read |
| All 62 cities public at activation | SC-4, OP-5 | Live check with the city list |
| Protected files untouched | SC-4, OP-5 | Template tests, policy simulation, hashes before and after 24 runs |
| WebApp block and its link | SC-7, SC-7b, OP-7 | Web CI, refusal tests, public check without JavaScript |
| Origin of manual uploads, restores of linked pages | SC-7b, SC-5c | Refusal and recovery tests for both hosts |
| Baseline, readiness, manual, re-review | SC-1, SC-8a, SC-8, OP-1, OP-2, OP-8 | Runbook records, private evidence, manual PDF |

## Rollback and blast radius

- Before the merge into `master`, nothing here reaches production. A faulty unit is reverted on the integration branch through a reviewed pull request.
- OP-API: if the server version fails, stop the site's requests, return to the earlier release and routing, confirm the answers without the parameter, and start OP-API again.
- Air that is no longer permitted or selected follows [withdrawing air](../specs/issue-3452.md#withdrawing-air) before the policy changes. A failed refresh does not end it, and disabling the schedule alone leaves the pages public. No version with that air is restored. Weather that loses its permission follows the same steps, and its page is withdrawn when no permitted weather is left. Private copies follow the [storage limit](../specs/issue-3452.md#storage-limit-of-private-weather).
- OP-4 publishes the routing function: the new rule only affects addresses under the new prefixes, which have no objects yet, and its undo is the earlier function version. From the merge of INT-F into `master` the manual release and its rollback no longer write `sitemap.xml`.
- OP-6 is a manual release of the marketing pages and is undone as the runbook describes for any release (the recorded earlier versions of the three documents); the generated pages and the sitemap are not part of it.
- After OP-5, a merged change to the site sources is public with the next successful hourly run. Undo: revert the merge; the next run renders every page for which it has a usable answer from the reverted sources, also the pages whose weather did not change. A run is repeated only by starting a new build, which reads the current `master`; an earlier build is not retried. A page the reverted change had added stays at its address, unlinked and out of the sitemap, until AK approves its deletion. The bucket keeps seven days of earlier versions for a manual restore. The job cannot write a protected key.
- A manual restore: disable the schedule, confirm that no build is running or waiting, check the versions for air that is not permitted, restore them, note the date and the keys for the readiness record, then enable the schedule after the source is corrected. Otherwise the next run would publish the same content again. The stored answers need no restore: they hold weather only. A restored page keeps its `content-sha256`, because a page that is not verified fails its city.
- A run that stops at a failed write leaves pages that each have their stylesheet. No page of a city whose request did not change shows older weather than before; after a change of a city's request the page of the earlier request can stay public until the next run, or the new page can show an earlier data time (specification, Data time). A page new in that run can link to another new page that is not uploaded yet. The sitemap is not written in that run, and the next run uploads the rest and writes it. Each city is compared with its own published page, also when nothing may be stored.
- OP-4 and the error responses of OP-5 change the distribution: recorded configuration before and after, and the earlier function version, as the runbook requires. Undo: restore both.
- To take back the whole integration after the launch, go in this order: stop the schedule and let running builds end; release the approved WebApp and marketing versions without links; restore routing and pages, with one named owner for `sitemap.xml`; retire the job; restore the earlier server last. Reverting the merge alone is not enough: it removes the publisher that the next repair would need.
- Disabling the schedule stops the job; published pages then stay as they are and age, and the three-hour alarm is silenced for that time on purpose.

## Risks

- **Riskiest part: the merge-is-publish coupling (D5).** A reviewer who misses a wrong sentence publishes it. Mitigations: the tree checks, the per-PR screenshots, the revert path. The alternative (manual release of the content pages) was rejected for its hand-kept page list and second sitemap writer.
- **Scaled-content policy.** Sixty-two pages from one template can read as generated filler. The comparison sentence, the data time, real server text and the original guides are the answer; city count stays at 62.
- **English server text on `es`, `pt`, `fr` pages** until #2612. SC-8 checks it before the request.
- **Visual Crossing budget** shared with app users. AK accepted this on 2026-12-13 without a gate.
- **The job's dependencies.** Each run needs GitHub and the package registry. An outage fails the run, keeps the published pages and raises the alarm; it cannot publish a partial tree.
- **Translation quality** in five languages without a native reviewer. The reader pass per language reduces, and does not remove, this risk.
