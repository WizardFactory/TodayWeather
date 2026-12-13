# Plan: site content on `todayweather.ai` for the AdSense re-review (#3452)

Consumes: [intent](../intent/issue-3452.md), [specification](../specs/issue-3452.md), the design record and investigation under `reports/sdlc/issue-3452/` (local evidence). Tracker: [#3452](https://github.com/WizardFactory/TodayWeather/issues/3452); SC-1 to SC-8 = #3453 to #3460.

## Repository facts that shape the split

- The landing has no build and no shared template: three hand-written pages whose header and footer are copied. Its checks (`scripts/verification/landing-page.test.mjs`) hardcode the page set and the sitemap, forbid scripts and inline styles, and require the subset font to cover all page text.
- Releases of the landing are manual ([runbook](../docs/operations/landing-deploy.md)); there is no uploader. The routing function rewrites two allowlisted Korean sub-pages and passes everything else to S3.
- `@todayweather/core` is raw TypeScript without browser dependencies and already normalizes Korean and overseas answers. The WebApp's transport and regional unit table are not loadable in Node.
- The WebApp catalogs hold the comparison sentence, grade words, headings and all help text in seven languages.
- `tsx`, `esbuild` and `vitest` are root devDependencies; Node is 22.12 or later.

## Decisions

The selected design is D1 to D10 of the design record, restated in the specification: one site build with a page manifest; the request built in core and shared with the WebApp; `normalizeWeather` unchanged; system fonts and `/site-assets/`; the hourly job as the only publisher of the new pages, the sitemap and `404.html`; a role limited to those keys; a failed city keeps its page and the run fails on six-hour staleness; one routing rule and a `404` error response; no analytics script on new pages; a `<noscript>` block and no `robots.txt` on the WebApp host.

Decisions taken here:

- **Language of the site build.** TypeScript run by `tsx`, so it can import `@todayweather/core` and the WebApp catalogs. Unit tests run under `vitest` in Node; the built-tree checks run under `node --test` inside `npm run test:landing`.
- **Content sources** are typed data modules (blocks: heading, paragraph, list, table, link), one per page and language. No Markdown dependency and no HTML in content.
- **`lastmod` of a content page** is the commit time of the last change to its sources (`git log`); the publishing workflow checks out full history. A build without history fails; it does not fall back to the current time.
- **Update list** comes from the `android/v*` and `ios/v*` tags at build time.
- **Manual and PDF.** The new pages are reading pages without a task flow, so no user manual is produced. Every pull request that adds or changes a page includes screenshots of the built page at phone and desktop width, light and dark.

## User scenarios

| ID | User and goal | Steps | Expected | Failure path |
| --- | --- | --- | --- | --- |
| S1 | A crawler or reviewer without JavaScript judges the site | Open `/` → Korean city index → Seoul page → guide index → a guide | Every page answers `200` and its text is in the HTML; each is reached within three links | A broken link or a page with empty content fails the built-tree checks, and nothing is published |
| S2 | A reader in Tokyo arrives from search on the Tokyo page | Read the current temperature and the comparison with yesterday → check the data time → follow the WebApp link | Japanese labels, values in °C, a data time at most 90 minutes old, the WebApp opens Tokyo | If yesterday's temperature is missing the sentence is absent, with no placeholder |
| S3 | A Spanish-speaking reader wants to know what the air grades mean | Open the fine-dust guide in Spanish → switch to Portuguese → open help | The same guide in each language, thresholds with their official source, alternates that point back | A missing translation fails the manifest test before merge |
| S4 | A reader opens a city whose provider failed this hour | The run skips the city → the reader opens the page | The previous page, with its own data time | After six hours without a new page the run fails and the owner is notified |
| S5 | A reader follows a wrong address | Open `/en/weather/nowhere/` | Status `404` and the not-found page with links to the city indexes | — |
| S6 | A change to a template breaks a page and is merged | The next run builds and checks the tree | The check fails, nothing is uploaded, the published site is unchanged, the run fails | The owner reverts the merge; the following run publishes the previous content again |
| S7 | A reader without JavaScript opens the WebApp | Open `app.todayweather.ai` | The product sentence and links to `todayweather.ai` and the city index | — |
| S8 | AK decides whether to request the re-review | Read the readiness record in the runbook | Each item with its date and result; the request is made only after AK approves | An unmet item (for example English server text on Spanish pages) is listed for AK's decision |

Scenarios S1 to S6 map to O1 and O2, S3 to O3, S7 to SC-7, S8 to O5. O4 is a check, not a scenario.

## Tasks and PR map

Each row is one pull request and one SDLC task with its own brief, cut from this plan and checked for builder readiness before it is routed. Every pull request stops at pre-merge.

| Task | Issue | Depends on | Purpose |
| --- | --- | --- | --- |
| C | #3452 | — | This contract (intent, specification, plan) |
| SC-5a | #3457 | C | Site build foundation: shell, stylesheet, manifest, built-tree checks, index and not-found templates |
| SC-2 | #3454 | SC-5a | City page generator on Seoul, Busan, Daegu; shared request and regional units in core |
| SC-3 | #3455 | SC-2 | All 62 cities and seven languages |
| SC-6a | #3458 | SC-5a | Content framework; help, about, updates in seven languages; guides in Korean and English |
| SC-6b | #3458 | SC-6a | Guides in Japanese, German, French, Portuguese, Spanish |
| SC-5b | #3457 | SC-5a | Routing rule, generated sitemap, structured data, links from the marketing pages |
| SC-4 | #3456 | SC-3, SC-5b | Publishing command, scheduled workflow, role policy, runbook |
| SC-7 | #3459 | C | `<noscript>` block in the WebApp |
| SC-1 | #3453 | C | Runbook record of the review answer and the measurement sources |
| SC-8 | #3460 | all, owner operations | Readiness record and the answer |

Critical path: C → SC-5a → SC-2 → SC-3 → SC-4. Beside it after SC-5a: SC-6a → SC-6b and SC-5b. Independent: SC-7, SC-1. The issues' dependency lines differ in two places (SC-2 and SC-6 wait for SC-5a) and are updated when this contract is accepted, together with the narrowing of #3459.

### SC-5a · Site build foundation

- Adds `landing/site/`: `build.ts` (content build and manifest), `templates/` (shell, city index, not found), `styles/site.css` (tokens, system fonts, dark mode, phone and desktop), `catalogs/` for navigation and footer text in seven languages, and an ignored output directory. Root `package.json` gains `build:site` and extends `test:landing`; `.github/workflows/landing.yml` runs the new tests.
- Adds `scripts/verification/landing-site.test.mjs`: the built-tree checks of the specification, reading the manifest.
- Keeps intact: the three marketing pages and `landing-page.test.mjs`, the subset font, `/landing-assets/`.
- Checks: `npm run test:landing` passes; the build run twice gives identical bytes; a test with a page that contains a `<script>` or a dead link fails the tree check.
- Screenshots of the shell and an index page.

### SC-2 · City page generator

- Core: `weatherRequest({lat, lon, airUnit})` returns path and query; `regionalUnits(country)` holds the unit table. `web/src/direct-api.ts` and `web/src/locale.ts` call them; WebApp behaviour and tests are unchanged.
- `landing/site/cities/`: `cities.json` with three cities, `fetch.ts` (headers, timeout, retry, size and type limits, four at a time), `page.ts` (normalization, sections, missing parts, comparison sentence, WebApp link), and recorded answers under the tests.
- Tests first (vitest): request equality with the WebApp's for `seoul`; a page from a recorded Korean answer contains every section; a sentinel current temperature yields no page and a named failure; a missing yesterday leaves the sentence out; no number is printed for a null value.
- Web CI runs because core and WebApp files change.
- One recorded live run for the three cities (read-only `GET`), with each page's data time.

### SC-3 · All cities and languages

- `cities.json` with 62 entries; coordinates from the catalog or the research record. City-page catalogs in seven languages, reusing WebApp keys where the wording exists.
- Tests: counts per language; `Accept-Language` per city; one recorded answer per language renders with labels of that language and no key in the HTML; °F for a United States city and °C for a German one; an overseas answer without air leaves the section out; three-hour rows cover 24 hours.
- One recorded live run for all cities. Its Visual Crossing cost is one run (at most 49 records per new overseas point); it is taken after AK confirms the plan and limit, or limited to the catalog cities until then.

### SC-6a, SC-6b · Content

- `landing/site/content/<lang>/`: guides, about, updates; help rendered from the WebApp catalogs. `landing/site/data/` holds one file per standard with its official source.
- Tests: every topic and page in seven languages (SC-6b completes the set; SC-6a asserts Korean and English and lists the pending languages explicitly, so the gap is visible and closes with SC-6b); reciprocal alternates; no key or placeholder; grade tables equal the data files; the data files equal the service thresholds; the updates page lists the tagged releases.
- Each guide cites its official sources. Translations are reviewed against #2613's wording rule by a reader pass per language; findings are fixed before review.

### SC-5b · Routing and discovery

- `infra/landing/route-request.js`: the pattern rule; `landing-edge.test.mjs` covers new, existing, protected and unknown paths and the function's size.
- Sitemap generation from the manifest with `lastmod` and alternates; structured data; links from the three marketing pages (their test's link list is extended).
- `specs/landing.md` URL contract, `landing/README.md`, and the runbook precondition on error responses.

### SC-4 · Hourly publication

- `landing/site/publish.ts`: compare with published objects, upload order, cache headers, freshness check, run summary. It takes an S3 client as input; tests use an in-test double and assert the set of keys written, the skip of unchanged files, the order, and the refusal of any key outside the job's patterns.
- `.github/workflows/site-publish.yml`: schedule, concurrency group, `if` on the role variable, OIDC, full-history checkout, Node 22.
- `infra/landing/site-publish-role-policy.json`: the role's policy document, with a test that it allows the job's key patterns and names none of the protected ones.
- Documents: runbook (sitemap ownership, activation, rollback, removal of a page), `specs/landing.md`, service overview and an architecture diagram for the job, `docs/development/ci-tiers.md` (the workflow is an operations job, not a check).

### SC-7 · WebApp `<noscript>`

- `web/index.html` and a test that the built document contains the block and that the document policy checks still pass. Web CI is the evidence. It reaches production with the next WebApp release.

### SC-1, SC-8 · Records

- SC-1: the runbook's State table and a section naming where each figure is read. SC-8: the readiness record and Google's answer.

## Owner operations (AK)

Each needs AK's approval when it is taken; none is done by a pull request.

| # | Operation | For | When |
| --- | --- | --- | --- |
| OP-1 | Search Console domain property: DNS `TXT` record in Route 53, sitemap submission | SC-1 | Any time |
| OP-2 | Naver Search Advisor registration with AK's Naver account | SC-1 | Any time |
| OP-3 | Confirm the Visual Crossing plan and `VC_DAILY_RECORD_LIMIT`; raise the limit if needed | SC-3 live run, SC-4 | Before overseas cities are requested hourly |
| OP-4 | Landing distribution: publish the routing function; check function and headers policy on the behaviour serving the other language prefixes; add the `404` error responses | SC-5b | After SC-5b merges, before OP-5 |
| OP-5 | Create the publishing role and the lifecycle rule; set the repository variable; watch the first run | SC-4 | After SC-4 merges and OP-3, OP-4 |
| OP-6 | Manual landing release of the marketing pages with their new links | SC-5b | After OP-5's first run |
| OP-7 | WebApp release that carries the `<noscript>` block | SC-7 | With the next WebApp release |
| OP-8 | AdSense re-review request | SC-8 | After the readiness record |

## Coverage

| Requirement | Task | Check |
| --- | --- | --- |
| Page set, addresses, manifest | SC-5a | Built-tree checks |
| Request equal to the WebApp's, limits | SC-2 | Request tests |
| Page content, missing parts, failure | SC-2, SC-3 | Page tests with recorded answers |
| 62 cities, language, units, formats | SC-3 | City list and rendering tests |
| Guides, help, about, updates in seven languages | SC-6a, SC-6b | Manifest and data tests |
| Navigation, sitemap, structured data, routing, not found | SC-5a, SC-5b, OP-4 | Tree checks, function tests, live check |
| Publishing keys, order, skip, cache, freshness | SC-4, OP-5 | Publisher tests, policy test, run history |
| Protected files untouched | SC-4, OP-5 | Policy test, hashes before and after 24 runs |
| WebApp block | SC-7 | Web CI |
| Measurement, readiness, re-review | SC-1, SC-8, OP-1, OP-2, OP-8 | Runbook records |

## Rollback and blast radius

- Before OP-5 nothing here reaches production except through the existing manual release.
- After OP-5, a merged change to the site sources is public within the hour. Undo: revert the merge; the next run restores the earlier pages. The bucket keeps seven days of earlier versions for a manual restore. The job cannot write a protected key.
- OP-4 changes the distribution: recorded configuration before and after, and the earlier function version, as the runbook requires. Undo: restore both.
- Unsetting the repository variable stops the job; published pages then stay as they are and age.

## Risks

- **Riskiest part: the merge-is-publish coupling (D5).** A reviewer who misses a wrong sentence publishes it. Mitigations: the tree checks, the per-PR screenshots, the revert path. The alternative (manual release of the content pages) was rejected for its hand-kept page list and second sitemap writer.
- **Scaled-content policy.** Sixty-two pages from one template can read as generated filler. The comparison sentence, the data time, real server text and the original guides are the answer; city count stays at 62.
- **English server text on `es`, `pt`, `fr` pages** until #2612. SC-8 checks it before the request.
- **Visual Crossing budget** shared with app users (OP-3).
- **Late or dropped scheduled runs.** The freshness check reports them; the fallback is an AWS schedule with the same commands.
- **Translation quality** in five languages without a native reviewer. The reader pass per language reduces, and does not remove, this risk.
