# Plan: site content on `todayweather.ai` for the AdSense re-review (#3452)

Consumes: [intent](../intent/issue-3452.md), [specification](../specs/issue-3452.md), the design record and investigation under `reports/sdlc/issue-3452/` (local evidence). Tracker: [#3452](https://github.com/WizardFactory/TodayWeather/issues/3452); SC-1 to SC-8 = #3453 to #3460.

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

- **Language of the site build.** TypeScript run by `tsx`, so it can import `@todayweather/core` and the WebApp catalogs. `npm run test:site` runs everything this work adds: the unit tests under `landing/site/` (`vitest`), the template tests and the built-tree checks (`node --test`). The landing workflow runs it on every change under `landing/`, `infra/landing/` or to those test files. `npm run test:landing` is not changed in what it needs: no installed package and no Git history.
- **Content sources** are typed data modules (blocks: heading, paragraph, list, table, link), one per page and language. No Markdown dependency and no HTML in content.
- **`lastmod` of a content page** is the commit time of the last change to its sources (`git log`); for the updates page it is the later of that and the date of the newest final tag it lists. The hourly job and the landing workflow read the full history and the tags. A build without history fails; it does not fall back to the current time. The three marketing addresses carry no `lastmod` in the sitemap: their public version changes only with a manual release, which the build does not see.
- **Update list** comes from the final `android/vX.Y.Z` and `ios/vX.Y.Z` tags at build time; the tag list is an input of the build function, so tests pass their own.
- **The job's resources** are one CloudFormation template under `infra/landing/site-publish/`, as `infra/web/static/stack.json` is for the WebApp. The project's build specification is inline in the template and only clones the repository and calls its commands, so the commands themselves stay in `package.json`.
- **Manual and PDF.** The landing user manual (`docs/user/landing/manual.json`, its screenshots and `manual.pdf`) gains the new sections with screenshots of the public pages for S1, S2, S3 and S5. It is updated in SC-8's readiness step, when the pages are public, and its PDF is rendered and read page by page. Before that, every pull request that adds or changes a page includes screenshots of the built page at phone and desktop width, light and dark.

## User scenarios

| ID | User and goal | Steps | Expected | Failure path | Outcome · shown by |
| --- | --- | --- | --- | --- | --- |
| S1 | A crawler or reviewer without JavaScript judges the site | After OP-6 (the marketing pages are released with their links): open `/` → Korean city index → Seoul page → guide index → a guide | Every page answers `200` and its text is in the HTML; each is reached within three links | A broken link or a page with empty content fails the built-tree checks, and nothing is published | O1 · tree checks (SC-5a, SC-5b, SC-5c); live check command after OP-6; manual screenshots (SC-8) |
| S2 | A reader in Tokyo arrives from search on the Tokyo page | Read the current temperature and the comparison with yesterday → check the data time → follow the WebApp link | Japanese labels, values in °C, a data time at most 90 minutes old, the WebApp opens Tokyo | If yesterday's temperature is missing the sentence is absent, with no placeholder | O2 · page and data-time tests (SC-2, SC-3); live check command; the link opened in a browser (SC-3 recorded run) |
| S3 | A Spanish-speaking reader wants to know what the air grades mean | Open the fine-dust guide in Spanish → switch to Portuguese → open help | The same guide in each language, thresholds with their official source, alternates that point back | A missing translation fails the manifest test before merge | O3 · manifest and data tests (SC-6a, SC-6b); the language switch followed in a browser (SC-6b) |
| S4 | A reader opens a city whose provider failed this hour | The run renders the city's page from its stored answer → the reader opens it | The page with the earlier weather and its own data time, in the current template | After six hours without a new page the run fails and the owner gets the alarm e-mail; a job that stops running raises the second alarm | O2 · stored-answer and freshness tests (SC-4); both alarms received in OP-5 |
| S5 | A reader follows a wrong address | Open `/en/weather/nowhere/` | Status `404` and the not-found page with links to the city indexes | — | O1 · function tests (SC-5b); after the error responses are added in OP-5, a runbook request for a missing address, repeated in the runbook's check after a release |
| S6 | A change to a template breaks a page and is merged | The next run builds and checks the tree | The check fails, nothing is uploaded, the published site is unchanged, the run fails and the alarm is sent | The owner reverts the merge; the following run publishes the previous content again | O1 · publisher test "validation failure uploads nothing" (SC-4) |
| S7 | A reader without JavaScript opens the WebApp | Open `app.todayweather.ai` | The product sentence and links to `todayweather.ai` and the city index | — | O1 · Web CI test (SC-7); public check after OP-7 |
| S8 | AK decides whether to request the re-review | Read the readiness record in the runbook | Each item with its date and result; the request is made only after AK approves | An unmet item (for example English server text on Spanish pages) is listed for AK's decision | O4, O5 · readiness record (SC-8), including the ad-script check on the public pages |
| S9 | The builder of an SC task starts from this contract | Read the task's row and detail in this plan → read the specification sections it names | Every rule the task needs is in the specification; the contract passed the independent design review and the repository's document checks | A missing or contradictory rule goes back to this contract as a change of the specification before code is written | Contract criteria AC1, AC3, AC4 of the intent · design review record; document and artifact checks of this pull request |

## Tasks and PR map

Each row is one pull request and one SDLC task with its own brief, cut from this plan and checked for builder readiness before it is routed. Every pull request stops at pre-merge.

| Task | Issue | Depends on | Purpose |
| --- | --- | --- | --- |
| C | #3452 | — | This contract (intent, specification, plan) |
| SC-5a | #3457 | C | Site build foundation: shell, stylesheet, manifest, built-tree checks, index and not-found templates, landing workflow |
| SC-2 | #3454 | SC-5a | City page generator on Seoul, Busan, Daegu; shared request and regional units in core |
| SC-3 | #3455 | SC-2 | All 62 cities and seven languages |
| SC-6a | #3458 | SC-5a | Content framework; help, about, updates in seven languages; guides in Korean and English |
| SC-6b | #3458 | SC-6a | Guides in Japanese, German, French, Portuguese, Spanish |
| SC-5b | #3457 | SC-2, SC-6a | Routing rule, generated sitemap, structured data of the generated pages, architecture document |
| SC-5c | #3457 | SC-5b, OP-5 | Links and structured data on the three marketing pages, reachability check from `/` |
| SC-4 | #3456 | SC-3, SC-5b | Publishing command, the AWS job's template and build commands, live check command, runbook |
| SC-7 | #3459 | C | `<noscript>` block in the WebApp |
| SC-1 | #3453 | C | Runbook record of the review answer and the measurement sources |
| SC-8 | #3460 | SC-1 to SC-7 (with SC-5c), OP-1 to OP-7 | Readiness record and manual; after OP-8, the answer |

Critical path: C → SC-5a → SC-2 → SC-3 → SC-4. Beside it after SC-5a: SC-6a → SC-6b. SC-5b follows SC-2 and SC-6a, because its sitemap and structured data cover city and content pages. SC-5c is the only change to the three marketing pages; it is opened after SC-5b and merged only after OP-5, when the three pages it links to are public, so that no manual release can carry a link to a missing page. Independent: SC-7, SC-1. The issues' dependency lines differ in two places (SC-2 and SC-6 wait for SC-5a) and are updated when this contract is accepted. The narrowing of #3459 was agreed by AK on 2026-12-13 and is in the issue text.

### SC-5a · Site build foundation

- Adds `landing/site/`: `build.ts` (content build and manifest), `templates/` (shell, city index, not found), `styles/site.css` (tokens, system fonts, dark mode, phone and desktop), `catalogs/` for navigation and footer text in seven languages. The output directory is ignored and outside `landing/`, because the marketing check collects every `index.html` under `landing/`; `npm run test:landing` is run after a site build to show it. The manifest module is this task's; later tasks add page kinds through it and do not keep lists of their own. Navigation is rendered from the manifest, so the tree is complete with whatever pages exist.
- Root `package.json` gains `build:site` and `test:site`; `test:landing` is unchanged. `test:site` runs the unit tests with its own configuration, `landing/site/vitest.config.ts` (include `landing/site/**/*.test.ts`); the root `vitest.config.ts`, which includes only `packages/*/test` and `web/test`, is unchanged, so the web workflow runs what it ran. `.github/workflows/landing.yml` installs the packages before the site check, fetches the full history and the tags, runs both commands, and adds `packages/weather-core/**`, `web/src/i18n/**`, `web/src/locale.ts` and `scripts/verification/landing-site.test.mjs` to its paths.
- Adds `scripts/verification/landing-site.test.mjs`: the built-tree checks of the specification except reachability from `/`, reading the manifest; and a check of the workflow file: its pull-request and push path lists are equal and contain every input of the site tests. A task that adds an input adds it to the list and to this check.
- Keeps intact: the three marketing pages and `landing-page.test.mjs`, the subset font, `/landing-assets/`, the runbook's offline check.
- Checks: `npm run test:site` and `npm run test:landing` pass, the second also in a source archive without history; the build run twice gives identical bytes; a test with a page that contains a `<script>` or a dead link fails the tree check.
- Screenshots of the shell and an index page.

### SC-2 · City page generator

- Core: `weatherRequest({lat, lon, airUnit})` returns path and query; `regionalUnits(country)` holds the unit table. `web/src/direct-api.ts` and `web/src/locale.ts` call them; WebApp behaviour and tests are unchanged.
- `landing/site/cities.json` with three cities. `landing/site/cities/`: `fetch.ts` (headers, timeout, retry, size and type limits, four at a time), `time.ts` (data time to an instant in the city's zone), `answer.ts` (reads and normalizes an answer and decides whether it is accepted against a stored answer given with the request it answers; every thrown error becomes that city's failure), `page.ts` (sections, missing parts, comparison sentence, sources, WebApp link), and recorded answers under the tests.
- Tests first (vitest): request equality with the WebApp's for `seoul`; a page from a recorded Korean answer contains every section and prints its mixed one-hour and three-hour rows as they are; a sentinel current temperature, and an answer on which `normalizeWeather` throws, each yield a named failure of that city while the other cities are built; a missing yesterday leaves the sentence out; no number is printed for a null value; the data time of a Korean answer gives the same instant in `<time datetime>` and the manifest; an absent, unparseable or future data time fails the city; an answer earlier than the one given as stored is not used; a stored answer for other coordinates, language, air unit or time zone is ignored.
- Web CI runs because core and WebApp files change.
- One recorded live run for the three cities (read-only `GET`), with each page's data time.

### SC-3 · All cities and languages

- `cities.json` with 62 entries; coordinates from the catalog or the research record. City-page catalogs in seven languages, reusing WebApp keys where the wording exists.
- Tests: counts per language; `Accept-Language` per city; one recorded answer per language renders with labels of that language and no key in the HTML; °F for a United States city and °C for a German one; an overseas answer without air leaves the section out; overseas rows are printed through 24 hours after the data time; the data time of a city in a daylight-saving zone; the Visual Crossing credit on an overseas page and none on a Korean one.
- One recorded live run for all cities, with the WebApp link of one city opened in a browser. Its Visual Crossing cost is one run (at most 49 records per new overseas point).

### SC-6a, SC-6b · Content

- `landing/site/content/<lang>/`: guides, about, updates; help rendered from the WebApp catalogs. `landing/site/data/` holds one file per standard with its official source.
- SC-6a adds `server/lib/aqi.converter.js`, which the threshold test reads, to the landing workflow's two path lists and to the workflow check, so a change to the service's thresholds alone runs the comparison.
- Tests: every topic and page in seven languages (SC-6b completes the set; SC-6a asserts Korean and English and lists the pending languages explicitly, so the gap is visible and closes with SC-6b); reciprocal alternates; no key or placeholder; grade tables equal the data files; the data files equal the service thresholds; the updates page lists the final tags of a tag list that also holds candidate tags, newest first, and none of the candidates; with no change to a source file, a final tag later than the page's `lastmod` adds an entry and moves `lastmod` to the tag's date; a final tag earlier than that `lastmod` adds an entry and leaves it, both when the tag is older than the sources' last change and when it is newer than that change but older than the newest tag already listed. The tag list and the change times are given to the build as data.
- Each guide cites its official sources. Translations are reviewed against #2613's wording rule by a reader pass per language; findings are fixed before review. SC-6b follows the language links of one guide in a browser.

### SC-5b · Routing and discovery

- `infra/landing/route-request.js`: the pattern rule; `landing-edge.test.mjs` covers new, existing, protected and unknown paths and the function's size.
- Sitemap generation: the manifest pages with `lastmod` and alternates, the three marketing addresses with their address only, and no not-found page. The sitemap check on the built tree asserts all three: a manifest page without `lastmod` fails, a marketing address with one fails, and so does an entry for the not-found page. Structured data of the generated pages. This task does not edit the three marketing pages or `landing-page.test.mjs`.
- The not-found page declares `noindex`.
- Architecture: a new `docs/architecture/landing-site.md` (host, bucket prefixes, routing function, protected paths, generated pages, error responses), linked from the architecture index, with its Archify JSON and the HTML regenerated by the Archify skill and checked as artifact, in a browser and visually. The routing change is a route contract change, so the document is part of this pull request, not a later one.
- `specs/landing.md` URL contract, `landing/README.md`, and the runbook precondition on error responses.

### SC-5c · Links from the marketing pages

- The three marketing pages gain links to `/ko/weather/`, `/ko/guide/` and `/ko/help/`; the Korean home page gains its one `application/ld+json` block.
- `landing-page.test.mjs` is changed by this task only. Its `siteRoutes` map (the three files, their canonical addresses and the sitemap comparison) stays as it is. The link check accepts the three linked addresses without a file; the script rule allows exactly one `application/ld+json` block on the home page and still rejects every other script. `npm run test:landing` still passes in a source archive without packages or history.
- The subset font is regenerated with `scripts/landing-font-subset.py` for the new Korean link text, and the existing glyph check passes.
- `landing-site.test.mjs`: each of the three linked addresses is a page of the built tree, and the reachability check from `/` is turned on for the pages of the sitemap.
- Merge condition, stated in the pull request: OP-5 is done and the three linked addresses answer `200` on the public edge. Screenshots of the three marketing pages with their links.

### SC-4 · Hourly publication

- `landing/site/publish.ts`: read the stored answers and the published objects (listings, then metadata), choose each city's answer, render and check the whole tree, write in the specified order with content type, cache header and `content-sha256`, stop at a failed write, check freshness, and write the run summary last in every outcome. It takes its two stores as inputs; tests use in-test doubles and cover every case of the specification's "Stored answers and failure" row, the set of keys written, the skip of unchanged files, the order, and the refusal of any key outside the job's patterns.
- `infra/landing/site-publish/stack.json`: the CodeBuild project (one build at a time), its service role, the private state bucket with the 35-day expiry of run summaries, a schedule group with the hourly schedule as its only member (created disabled) and the schedule's role, trusted for that group's ARN and the account and able to start only this project, the two alarms and their notification topic. The project has no source connection (`NO_SOURCE`); its build specification is inline in the template: clone the public repository's `master` over HTTPS with full history and tags, then `npm ci` and the publishing command (`npm run publish:site`) from the checkout. No `buildspec.yml` file is added. `scripts/verification/landing-site-publish.test.mjs` reads the template: the job role's statements are evaluated against every job key and every protected key; its trust names only CodeBuild with the project's ARN condition; the schedule's role allows `StartBuild` on this project only and its trust has the group ARN and account conditions; the inline build specification names this repository's public address and `master`, fetches history and tags, and calls only the repository's commands; no statement allows a delete or a CloudFront action.
- `landing/site/check-live.ts` as `npm run check:site-live`: read-only `GET` of every expected address (the manifest of the sources and the 62 cities of the city list): `200`, content type, heading, and each city page's `<time datetime>`; it compares the public sitemap with the set of sitemap addresses from the generator's own function (manifest pages other than the not-found page, plus the three marketing addresses), reads every listed address, requests nothing outside `https://todayweather.ai/` (such a sitemap address is a failure) and judges the first response without following redirects; it reports pages over 90 minutes and fails on a missing or unexpected sitemap address, a status other than `200` on an expected page or a listed address, a page over six hours or an ad script. `/404.html` is one of the expected addresses (`200`, heading, `noindex`) and is outside the sitemap comparison. It requests no missing address: that status is a runbook request, `403` before the error responses are added and `404` after (OP-5). It is run by hand in the owner operations and for SC-8, never in CI.
- `test:site` includes this task's unit and template tests, and the landing workflow's paths cover them, so a change to the publisher, the template or a test alone runs them in pull-request CI.
- No GitHub workflow is added for publication and no repository variable or secret is needed.
- Documents: runbook (`sitemap.xml` leaves the packaging, the upload list and the rollback of the manual release with this change, before the first publishing build; the handover check made before that build: no manual release or rollback begun under the earlier procedure is open, a bundle packaged earlier is not uploaded again, and a rollback to an earlier release restores the three documents and leaves `sitemap.xml` alone; activation, alarms, stopping, repeating a run as a new build, rollback, removal of a page, and the check after a manual release: a missing address answers `403` before the error responses exist and `404` with the not-found page after), `specs/landing.md`, the service overview, `docs/architecture/landing-site.md` and its Archify diagram extended with the job (JSON, regenerated HTML, artifact, browser and visual checks), `docs/development/ci-tiers.md` (the job is an operations job outside CI).

### SC-7 · WebApp `<noscript>`

- `web/index.html` and a test that the built document contains the block and that the document policy checks still pass. Web CI is the evidence. It reaches production with the next WebApp release.

### SC-1, SC-8 · Records

- SC-1: the runbook's State table (one-line dated results) and a section naming where each figure is read and for which 28 days; the coordinator collects the baseline for both hosts before OP-5 enables the schedule and stores it, with console captures, in the private GTM workspace; a source without data is recorded as such. Both consoles are read back for the submitted sitemap.
- SC-8, first change: the readiness record and the landing user manual with its PDF. The record's 14-day part is read, not computed: the history of the two alarms, the project's list of builds and the output of the live check on the day of the record, with the cause of each failed build named from its log and run summary. The alarms and builds show how the job ran; the live check shows the pages on that day. No tool is added for it. After OP-8, a second small change records Google's answer as a dated one-line result. The text of the answer stays private.

## Owner operations (AK)

Each needs AK's approval when it is taken; none is done by a pull request.

| # | Operation | For | When |
| --- | --- | --- | --- |
| OP-1 | Search Console domain property: DNS `TXT` record in Route 53, sitemap submission | SC-1 | Any time; approved by AK on 2026-12-13 |
| OP-2 | Naver Search Advisor registration with AK's Naver account | SC-1 | Any time; approved by AK on 2026-12-13 |
| OP-3 | Withdrawn: AK decided on 2026-12-13 that the Visual Crossing plan and limit do not gate this work | — | — |
| OP-4 | Landing distribution: publish the routing function; read function, headers policy and cache policy on every behaviour that serves the new prefixes and `sitemap.xml`; add behaviours only if needed | SC-5b | After SC-5b merges, before OP-5 |
| OP-5 | Deploy the job's template with the schedule disabled and AK's e-mail subscribed; add the lifecycle rule; simulate the role's policy; receive the no-success alarm (about three hours after the deployment) and the failed-build alarm (a build started with a build specification that only fails); make the runbook's handover check for `sitemap.xml`; start a normal build and run the live check, which includes `/404.html` at its own address (`200`): all 62 cities public, or a further build, or AK's approval of named exceptions; then add the two `404` error responses and request a missing address (`404` with the not-found page) and `/404.html` itself (`200`); enable the schedule and read the first build the schedule started | SC-4 | After SC-3, SC-4, SC-5b and SC-6a merge, after OP-4, and after SC-1's baseline is collected |
| OP-6 | Manual landing release of the marketing pages with their new links | SC-5c | After SC-5c is merged, which itself waits for OP-5 and for the Korean city index, guide index and help page to answer `200` on the public edge |
| OP-7 | WebApp release that carries the `<noscript>` block | SC-7 | With the next WebApp release after the Korean city index is public |
| OP-8 | AdSense re-review request | SC-8 | After SC-8's readiness record is merged |

The schedule can be enabled before SC-6b: navigation and language links follow the manifest, so the published tree is complete with the languages that exist, and SC-8's readiness needs all seven.

## Coverage

| Requirement | Task | Check |
| --- | --- | --- |
| Page set, addresses, manifest, navigation from the manifest | SC-5a | Built-tree checks |
| Landing workflow, its path lists and the two check commands | SC-5a, SC-6a | Workflow run; workflow check; `test:landing` in a source archive |
| Request equal to the WebApp's, limits | SC-2 | Request tests |
| Page content, missing parts, hourly rows as given, sources | SC-2, SC-3 | Page tests with recorded answers |
| Data time | SC-2, SC-3, SC-4 | Time tests; stored answer and sitemap in publisher tests |
| 62 cities, language, units, formats | SC-3 | City list and rendering tests |
| Guides, help, about, updates (final tags) in seven languages | SC-6a, SC-6b | Manifest, data and tag tests |
| Structured data, routing rule, architecture document | SC-5b, OP-4 | Tree checks, function tests, Archify checks; in OP-4 the recorded configuration of the behaviours and the runbook's requests for the existing addresses |
| Generated sitemap | SC-5b, SC-4, OP-5 | Sitemap check on the built tree (manifest pages with `lastmod`, marketing addresses without, no not-found page); the live check's sitemap comparison after the first publishing build |
| Marketing page links, reachability from `/`, subset font | SC-5c, OP-6 | `test:landing` in a source archive, tree checks, public check after the release |
| Not found | SC-5a, SC-5b, SC-4, OP-5 | Tree checks (`noindex` on the page, no sitemap entry); function tests for unknown paths; live check (`/404.html` at its own address answers `200`); runbook requests after the error responses are added (a missing address answers `404` with the page's heading), repeated in the check after a release |
| Stored answers, city without an answer, earlier answer, template change, failed write and the following run | SC-4 | Publisher tests |
| Publishing keys, order, content type, skip, cache, freshness, run summary | SC-4 | Publisher tests |
| Job, schedule and their roles, alarms | SC-4, OP-5 | Template tests; both alarms received; the first scheduled build read |
| All 62 cities public at activation | SC-4, OP-5 | Live check with the city list |
| Protected files untouched | SC-4, OP-5 | Template tests, policy simulation, hashes before and after 24 runs |
| WebApp block | SC-7 | Web CI |
| Baseline, readiness, manual, re-review | SC-1, SC-8, OP-1, OP-2, OP-8 | Runbook records, private evidence, manual PDF |

## Rollback and blast radius

- Before OP-4 nothing here reaches production except through the existing manual release. OP-4 publishes the routing function: the new rule only affects addresses under the new prefixes, which have no objects yet, and its undo is the earlier function version. From the merge of SC-4 the manual release and its rollback no longer write `sitemap.xml`.
- OP-6 is a manual release of the marketing pages and is undone as the runbook describes for any release (the recorded earlier versions of the three documents); the generated pages and the sitemap are not part of it.
- After OP-5, a merged change to the site sources is public within the hour. Undo: revert the merge; the next run renders every page from the reverted sources, also the pages whose weather did not change. A run is repeated only by starting a new build, which reads the current `master`; an earlier build is not retried. A page the reverted change had added stays at its address, unlinked and out of the sitemap, until AK approves its deletion. The bucket keeps seven days of earlier versions for a manual restore. The job cannot write a protected key.
- A manual restore: disable the schedule, confirm that no build is running or waiting, restore the versions, note the date and the keys for the readiness record, then enable the schedule after the source is corrected. Otherwise the next run would publish the same content again. The stored answers need no restore: they hold weather only.
- A run that stops at a failed write leaves pages that each have their stylesheet. No page of a city whose request did not change shows older weather than before; after a change of a city's request the page of the earlier request can stay public until the next run, or the new page can show an earlier data time (specification, Data time). A page new in that run can link to another new page that is not uploaded yet. The sitemap is not written in that run, and the next run uploads the rest and writes it.
- OP-4 and the error responses of OP-5 change the distribution: recorded configuration before and after, and the earlier function version, as the runbook requires. Undo: restore both.
- Disabling the schedule stops the job; published pages then stay as they are and age, and the three-hour alarm is silenced for that time on purpose.

## Risks

- **Riskiest part: the merge-is-publish coupling (D5).** A reviewer who misses a wrong sentence publishes it. Mitigations: the tree checks, the per-PR screenshots, the revert path. The alternative (manual release of the content pages) was rejected for its hand-kept page list and second sitemap writer.
- **Scaled-content policy.** Sixty-two pages from one template can read as generated filler. The comparison sentence, the data time, real server text and the original guides are the answer; city count stays at 62.
- **English server text on `es`, `pt`, `fr` pages** until #2612. SC-8 checks it before the request.
- **Visual Crossing budget** shared with app users. AK accepted this on 2026-12-13 without a gate.
- **The job's dependencies.** Each run needs GitHub and the package registry. An outage fails the run, keeps the published pages and raises the alarm; it cannot publish a partial tree.
- **Translation quality** in five languages without a native reviewer. The reader pass per language reduces, and does not remove, this risk.
