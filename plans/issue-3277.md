# Plan: WebApp native ads with AdSense in-feed slots (#3277)

Consumes [issue #3277](https://github.com/WizardFactory/TodayWeather/issues/3277), the [intent](../intent/issue-3277.md) and the [spec](../specs/issue-3277.md) (case IDs BC, EL, AD, RQ, LY, CS, CP). Planned against `master` at `b27b44dd4` on 2026-12-02. This plan owns the decomposition; the issue owns task status. WA-0 to WA-7 have since merged; the [integration plan](#integration-plan) covers what remains. For the original split, AK authorized the AdSense application (O1) and this contract's PR up to pre-merge on 2026-12-02; each later task and every production change needs its own authorization.

## Integration plan

**Owner decision (AK, 2026-12-31).** The rest of the work under [#3277](https://github.com/WizardFactory/TodayWeather/issues/3277) is executed on `integration/3277-web-ads`. Every unit is reviewed and merged there. One pull request then takes that branch to `master` and stops at [pre-merge](#final-pre-merge-checkpoint). The decision covers building the units, their integration merges and the tracker edits listed below. It does not cover the merge into `master`, a deployment, a console action, a provider agreement or turning ads on.

### Baseline and scope

The integration branch starts at `a20242170`. That commit already contains these merges:

| Work | Pull requests | What this program must leave intact |
| --- | --- | --- |
| WA-0 to WA-3 | #3278, #3281, #3283, #3285 | The seller record, the document policy and the coordinate-free addresses |
| WA-4 to WA-7 | #3296, #3300, #3301, #3302 | The in-feed slots with their tests, and `web/ads-release.json` at `false` |
| #3452 contract, SC-5a | #3461, #3462 | The site manifest and its checks, which later units extend |
| SC-7, SC-1 documentation | #3463, #3476 | The WebApp's link to the city index. The baseline figures are still to be read (SC-1) |

[#3452](https://github.com/WizardFactory/TodayWeather/issues/3452) is a separate top-level issue: it owns the site content and is the parent of #3453 to #3460. AK approved the tracker edits, and they were made on 2026-12-31:

- [#3534](https://github.com/WizardFactory/TodayWeather/issues/3534) (**SC-Air**, the server1 selector) was created as a child of #3452.
- #3277, #3452, #3454, #3456, #3457, #3459 and #3460 now state the request, the order and the launch conditions of the amended contract.

Outside this program: the automatic provider chain ([#2628](https://github.com/WizardFactory/TodayWeather/issues/2628)), the Spanish, Portuguese and French server text that 15 city pages wait for ([#2612](https://github.com/WizardFactory/TodayWeather/issues/2612)), server2, the native apps' defaults, and any change found on an unrelated branch.

### Branch and review protocol

1. **INT-0 first.** It merges this contract: the intent, specification and plan of #3277 together with the [intent](../intent/issue-3452.md), [specification](../specs/issue-3452.md) and [plan](issue-3452.md) of #3452. Its checks cover links and anchors, the unit graph, the tracker mapping and the coverage of every outcome. No unit starts from an unmerged contract. A provider permission that is still open does not hold a unit, because the site's selection is then `none`.
2. **One coordinator, fresh branches.** The coordinator alone moves the integration branch and records its tip. A unit branch is cut from that tip after the unit's prerequisites have merged, never from another open unit. Unit IDs, dependencies, owned files and checks are in the [task map](issue-3452.md#tasks-and-pr-map).
3. **One unit, one pull request**, with `integration/3277-web-ads` as its base; a unit never targets `master`. Before a builder is assigned, the unit has its issue, inputs, write boundary, a passing case and a failing case. The pull request records author, base, head, checks and the paired independent reviews. The merge is pinned to the reviewed head. No direct push to the integration branch, no rewritten history, no auto-merge and no merge queue. Issues are cited as "Refs", because their operations come later.
4. **Moved base.** Before each merge, compare the unit with the current tip and try the merge. If the base moved, update the unit branch and renew the checks and reviews that the difference touches. After the merge, record its commit, confirm that it is an ancestor of the tip, and rerun the shared checks before dependent units start. A unit that breaks the branch is fixed or reverted through another reviewed pull request, and its dependants wait.
5. **INT-F last.** It adds no feature. When all units are in, fetch `master` and bring any drift in through a reviewed sync pull request to the integration branch. Verify the combined tree. Then open the one pull request to `master`, citing #3277 and #3452, with baseline, unit map, checks, operations still to do, limits and rollback. Corrections go through a unit pull request and update the same final pull request.

### Final pre-merge checkpoint

The rows are the clauses of the [integration contract](../specs/issue-3277.md#integration-contract).

| Clause | Shown on the combined candidate by | The candidate stops here on |
| --- | --- | --- |
| I1 | The offline server regression and the gateway, KMA and DSF tests in both database modes. Answers with and without a selector pass through core and the city renderer, with interleaved calls, invalid input, stale data and absent air. WebApp requests and the native and widget fixtures are compared with those of the baseline | Air from another source, a cache hit across selections, a changed default, an additional or paid provider call, a gateway that does not acknowledge the selection, a stored field without permission |
| I2 | `npm run test:landing` in a source archive and again after a site build; `npm run test:site`; two builds with equal bytes; 62 cities, seven languages and 156 sitemap addresses; the size of the routing function, the protected paths, the role template and injected faults. Screenshots at both widths and themes, translations, diagrams and source links are looked at | A missing page or language, unexpected output, a wrong date, a write outside the job's keys, a failure without a way back |
| I3 | Offline: a linked release attempted too early writes nothing; recovery without links works; the manual release no longer writes the sitemap; the schedule is created disabled; the job starts in mode `activation` and checks the approved commit of public `master` first. The upload and restore paths of both hosts are exercised, each with a case that passes and one that is refused. A clean integration artifact is refused with a valid record and healthy targets. Old HTML with withdrawn air stops the job | A manual release or restore that can publish a dead link or withdrawn air, an integration build that can be released, two writers of one key |
| I4 | The web checks on the real combined diff (types, units, builds, browser tests with and without ad fixtures); the release metadata without ads; the policy and coordinate cases; no ad script on the landing; protected files unchanged; no private value in the diff | A live ad request in a test, a changed switch, an identifier in the repository, a weaker protection |
| I5 | The record below, for one base, head and merge result | Evidence that is missing, failed, pending or older than the candidate |

- **Record.** Target commit, head, merge base, resulting tree, file list and diff digest, with every unit traced to its merge. No unrelated import, conflict remainder or stale generated file. Whitespace, document links and the artifact policy are checked on the staged and on the outgoing content. Changed architecture diagrams have their source, HTML and visual checks renewed.
- **CI.** The landing, web and server offline workflows start only for matching paths, and their push runs only on the default branches, so a workflow that did not start proves nothing. Run its commands in isolation and record that, and repair a path list that misses an input. All required checks of the final pull request pass. Exact release checks run again on the eventual release commit.
- **Review.** Two fresh independent reviews read the full diff, whatever the unit reviews concluded, with reviewers chosen by the rules in force for the actual author. Every required finding is resolved and every thread closed. Findings, decisions and rechecks are recorded. A change after that renews what it touches.
- **Hand-over.** AK receives the pull request with its base, head and merge result, the checks and reviews, the remaining risks, the operations still to do and the rollback. Auto-merge is off and the pull request is in no queue. **It is not merged into `master`.** #3277 and #3452 stay open.

### After the checkpoint

Nothing before this point needs a production build, and nothing after it follows automatically.

1. **Merge and launch.** After AK's merge and the release checks of that exact commit, the [owner operations of the site plan](issue-3452.md#owner-operations-ak) run in their order: permissions, server1 and the real gateway, the baseline, routing, the first publication, the links, the public checks. Merging does not start the hourly job.
2. **Dated evidence.** SC-8 adds observations, the manual and Google's answer when they exist, as later documentation changes. Until Google approves, ads stay off. The answer is recorded on both issues, and neither is closed for an answer that is pending or negative.
3. **Ads.** Only an approval by Google opens [O2 to O4](#owner-operations-ak): recheck the policy text against the release, publish it, read the live header state and make only the transitions that are still needed. The switch and the ad values are a separate change, released from the exact artifact of a `master` push. This program contains neither.

## Original WebApp delivery record

From here on, the text is the plan of 2026-12-02 for WA-0 to WA-7 with its design decisions and constraints. New work follows the integration plan above.

## Repository facts that shape the split

- The WebApp is a static build served from S3 and CloudFront with no server. Its CSP is one response header. The template `infra/web/static/stack.json` holds the policy text and the local preview (`scripts/web-static-preview.mjs`) reads it from there; the upload preflight (`scripts/deploy-web-static.mjs`) reads the live CloudFront response headers policy; the live smoke (`scripts/web-live-smoke.mjs`) reads the header of the live response. Browser tests run the production bundle under the template policy and fail on any violation.
- The same `preflight` is called by the backup step (`scripts/web-release-snapshot.mjs`), which has no candidate, and the guarded release workflow (`.github/workflows/web-release.yml`) runs backup, upload and live smoke in that order.
- The service worker (`web/public/sw.js`) answers navigations from the network first and from the cached `index.html` only when the network fails.
- `web/src/transport-config.ts` and `web/vite.config.ts` already validate build-time values and write them to `release.json`; ad values follow the same pattern.
- The deployment candidate is the `web-static-dist` artifact of a successful `push` run of `.github/workflows/web.yml` on `master` for the exact commit; pull-request, manual-dispatch and local builds are not candidates, and the workflow is path-filtered, so a commit needs a web-path change to get one ([runbook](../infra/web/static/README.md)). That workflow runs Chromium only. `playwright.config.ts`, `scripts/web-static-preview.mjs`, `scripts/web-precache.mjs` and the browser tests' global setup are fixed to `web/dist`. Production upload is a manual, separately authorized operator step.
- Coordinate places have the ID `p_<lat>_<lon>` (`packages/weather-core/src/index.ts`), used as the route segment in `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/Notifications.tsx` and parsed by `web/src/deeplink.ts`. `web/e2e/deeplink.spec.ts` asserts `p_…` addresses after a preview is saved.
- `restoreState` (`web/src/state.ts`) rebuilds each saved place from the fields it knows, and the app saves that state again after start, so an older build drops any field added to a place. The backup file is the preferences without the current-location entry, and import goes through `restoreState`.
- The weather views hourly, daily and overview are one component (`WeatherDetails` in `web/src/Weather.tsx`) scrolled to different sections; the air view is a separate component in the same page. `/locations` keeps its search text as component state on the same route.
- `web/src/main.tsx` renders under `React.StrictMode` and already awaits the language before the first render; `/theme.js` is a parser-inserted script that the precache list, the route function's allowlist and two tests name, and the route function answers 404 for a file it does not list.
- The app adopts preferences changed in another tab through a `storage` event (`web/src/App.tsx`), for the preferences and display records only.
- `scripts/web-layout-check.mjs` opens pages with an empty saved-places state and weather fixtures, measures right after navigation, and skips a browser that cannot start.
- `todayweather.ai` root objects (`/app-ads.txt`, `/mobile/*` policy pages from `client/fastlane/privacy/`) are published by hand and protected by the [landing spec](../specs/landing.md); the landing edge function is planned, not built. The policy pages exist in Korean, English and Japanese and say they do not cover the WebApp; the other four languages are task LP-05 of the [landing plan](landing.md).
- The repository is public. Ad identifiers stay out of Git ([private inputs](../docs/operations/private-inputs.md)); they are visible in any shipped bundle.
- PR CI must finish in minutes without secrets; slow and exact checks belong to release CI ([CI tiers](../docs/development/ci-tiers.md)). The WebApp's release tier today is the guarded release and the live smoke; it has no browser matrix.

## Decisions

Settled by AK: native ads in the WebApp (2026-12-02); coordinate-free addresses are part of this issue (D3, AK, 2026-12-02). AK left the other choices to the planner on 2026-12-02; they stand as written below unless AK changes one before the affected task starts.

| ID | Choice | Decision | Affects |
| --- | --- | --- | --- |
| D1 | Network and format | Google AdSense in-feed units. Only AdSense in-feed or in-article and Ad Manager native styles offer a content-styled web format; Ad Manager adds an account and usually a Google representative. | All |
| D2 | Placements | One slot per page on the weather page, the air page and saved places. None on nationwide views, warnings, shared-link previews or anywhere else (spec EL). | WA-4, WA-5 |
| D3 | Coordinates in addresses (AK, 2026-12-02) | Saved coordinate places get a coordinate-free address in this issue; unsaved ones and `/loc` previews keep their address and carry no ad. The app lists the clean addresses it produces; a document loaded at any other address never gets the ad script, and moving between the two kinds loads a new document (spec AD). | WA-3, WA-4 |
| D4 | CSP | The hash form of Google's strict policy, written into `index.html` by the build. The response header goes from today's policy through a bridge state to a reduced one, so scripts stay restricted during the transition and a rollback (spec CS). The ads build follows Google's example, including `'unsafe-eval'`; the ad-free build keeps today's limits. | WA-2, WA-4 |
| D5 | Turning ads off | Release an ad-free build. No remote switch and no remote configuration SDK; pages already open keep ads until they reload. | WA-7 |
| D6 | Measurement | AdSense reports only. No analytics SDK in the WebApp; adding AdSense earnings to GTM reporting is not part of this issue. | WA-7 |
| D7 | Themes | Two ad units per placement (light, dark), six in all. Giving the same pair to every placement works without a code change, at the cost of per-placement reports. | O2, WA-4 |
| D8 | Order | AdSense approval is requested first, because it is the capability everything depends on and can take weeks. Engineering tasks merge ad-free. The first production release with ad values comes last. | All |
| D9 | Where the values live and how ads are switched | GitHub Actions repository variables, passed to the candidate build only on a `master` push, and a copy in `~/.config/todayweather/web/` with a private-inputs snapshot. A tracked switch, `web/ads-release.json`, decides whether the candidate uses them (spec BC-6): turning ads on or off is a reviewed web-path change, which also gives the commit its `master` push artifact. Pull-request builds stay ad-free. | O3, WA-4 |
| D10 | Scope of the address guarantee | Every address the app, a link or a redirect produces is covered. Text the reader types into the address bar of an open ad page is not (spec AD-13): no page can prevent a typed fragment, and it is the reader's own input. The app reloads at once and makes no request in between. | WA-3, WA-4 |

## User scenarios

| ID | User | Goal | Prerequisites | Steps | Expected | Failure path | Criteria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Reader | Read the forecast | Ads build, catalog place | Open hourly, scroll to the end; switch to daily and overview | One ad between the air summary and precipitation; it stays through the view switches; charts and tabs work | Unfilled or blocked: no gap, the page looks ad-free | C1, C2, C3 |
| S2 | Reader | Check air quality | Ads build | Open the air page, change pollutant and station, scroll | One ad after the hourly pollutant panel; no new request on the changes | No air data: empty state, no ad | C1, C2 |
| S3 | Reader | Pick a saved place | Ads build, saved places | Open saved places, type in search, clear it, open a place | Ad below the last place; none while searching; the opened page requests its own ad | No saved place: no ad | C1, C2 |
| S4 | Reader at the current location | Keep the position private | Ads build | Press current location; reload; open an old `p_…` bookmark | The address has no coordinates; the bookmark lands on the same place at its new address; ads appear | A `p_…` address of an unsaved place, `/loc`, or any address with something extra: weather as today, no ad, and the ad script is not in that document. An `s_…` address from another browser: "select a place". Storage full: the place stays unsaved at its coordinate address | C2 |
| S5 | Reader | Stay on a page | Ads build, ad filled | Leave the tab for an hour, return, let data refresh, change theme and language | The same ad; no new request | — | C2 |
| S6 | Reader offline or with an ad blocker | Use the app | Ads build | Open pages offline or with the ad host blocked | Weather from snapshots as today; no ad, no gap, no message | — | C1, C3 |
| S7 | Visitor from the EEA | Choose about ad cookies | Ads build, message configured | Open a weather page; later open Settings, also without visiting an ad page first | Google's consent message appears; Settings offers "Ad privacy choices" and reopens it | No choice applies in the region: the row says so | C6 |
| S8 | Reader on any build | Understand what is collected | — | Open Help and Settings privacy text; follow the policy link | The in-app text names Google's ad script, its cookies and the opt-out in the reader's language; the policy page opens in Korean, English or Japanese | Another UI language: the English policy page | C6 |
| S9 | Operator | Ship without ads, or turn them off | — | Set the release switch to `false` in a pull request, merge, upload the `master` push artifact | No ad script, no consent message, no slot; `release.json` says `"ads": false` | Switch `true` with values missing or malformed: the candidate build fails. `release.json` differs from the switch: the workflow fails | C4 |
| S10 | Operator | Release and roll back safely | — | Bridge header; upload the first artifact with a document policy; later reduce the header and release ads; roll back from the ads release to an artifact from before the change by the spec's four steps | Every step keeps scripts restricted and the app running, and the live smoke passes after each; backup works in each header state; the restored old artifact loads its appearance script and installs its service worker | A pair of artifact and header that cannot run or would run without a script policy: the preflight refuses it | C5 |
| S11 | Operator | Confirm production | Site approved, units created | Open each placement in light and dark, view only; read the AdSense report | Filled ads, no CSP violation, impressions per unit | Rejected site: no ads release; the ad-free build stays | C7 |

C1 to C7 are the completion criteria of #3277 in their order.

## Tasks and PR map

Every PR targets `master` and merges ad-free: no ad values exist in the build until O3. Merge a PR's moved base into its branch before pushing.

| PR | Task | Purpose | Depends on | Owned scope |
| --- | --- | --- | --- | --- |
| PR-0 | WA-0 | This contract | — | `intent/`, `specs/`, `plans/issue-3277.md`, `docs/architecture/diagrams/web-ad-delivery.*`, its row in `docs/architecture/README.md`, the `.gitignore` entry for its local receipt |
| PR-1 | WA-1 | `ads.txt` record | O1 (done) | `specs/landing.md` protected paths, `docs/operations/monetization.md` web section (seller line, how it was published, read-back) |
| PR-2 | WA-2 | Document policy and bootstrap | PR-0 | `web/vite.config.ts`, `web/index.html`, `web/public/theme.js` (stays served), `infra/web/static/stack.json` and README, `scripts/web-static-preview.mjs`, `scripts/web-live-smoke.mjs`, `scripts/deploy-web-static.mjs`, `scripts/web-release-snapshot.mjs`, `scripts/web-precache.mjs`, the shared policy rules `scripts/web-csp.mjs` and the operator's header-change tool `scripts/web-header-state.mjs` (both new), `.github/workflows/web.yml` and `web-release.yml`, `playwright.config.ts`, their tests, and the sentences of `docs/architecture/web-client.md`, `docs/webapp/testing.md` and `docs/development/ci-tiers.md` that describe the header CSP. `infra/web/static/route-request.js` and `web/public/sw.js` do not change. |
| PR-3 | WA-3 | Coordinate-free addresses and clean documents | PR-0 | `web/src/state.ts`, `web/src/main.tsx` (key migration before the first render), route helpers, the navigation helper and `resolvePlace`, `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/Notifications.tsx`, `web/src/deeplink.ts`, `web/e2e/deeplink.spec.ts` and other address assertions, `specs/deeplink.md`, `docs/architecture/web-client.md` |
| PR-4 | WA-4 | Ad module and the weather slot | PR-2, PR-3 | `web/src/ads/` (new), the visit hook in the route shell, `web/ads-release.json` (new, `false`; read by the workflow only), a small script for the workflow that chooses the candidate's inputs from the switch and compares `release.json` with it, `web/vite.config.ts` (values, `release.json`, ads policy), `web/src/Weather.tsx` (one line), `web/e2e/` stub and the build directories of the test projects, `playwright.config.ts`, `scripts/web-static-preview.mjs` and `scripts/web-precache.mjs` (build directory as a parameter), `scripts/deploy-web-static.mjs` (fixture ID refusal), `.github/workflows/web.yml` |
| PR-5 | WA-5 | Air and saved-places slots | PR-4 | `web/src/Weather.tsx` (air), `web/src/App.tsx` (saved places), `web/src/style.css`, `scripts/web-layout-check.mjs` and its fixtures |
| PR-6 | WA-6 | Consent entry and privacy text | PR-4 | `web/src/ads/loader.ts`, Settings and Help in `web/src/App.tsx`, `web/src/i18n/*`, `client/fastlane/privacy/*` (Korean, English, Japanese) |
| PR-7 | WA-7 | Release documents | PR-5, PR-6 | `docs/webapp/` (manual, specification S13, testing), `docs/architecture/web-client.md`, `docs/operations/monetization.md`, `infra/web/static/README.md`, diagram refresh |

PR-2 and PR-3 are independent and may be built in parallel. PR-4 needs both: PR-2 for the policy, PR-3 for the `s_<key>` addresses and the clean-document rule its loader relies on. PR-5 and PR-6 both extend PR-4 and touch different files except `web/src/App.tsx`; the second rebases on the first. Each PR adds and runs the browser cases the spec's Verification lists under its task; the Web app workflow runs the whole suite on every later PR, so cases that span tasks run from the PR that completes them.

Critical path: O1 (approval, days to weeks) alongside PR-2 and PR-3 → PR-4 → PR-5 and PR-6 → PR-7 → O2, O3 → ads release.

### WA-0 · Contract (docs PR)

- **Outcome.** Intent, spec with numbered cases, this plan and the ad delivery diagram.
- **Checks.** Links resolve; every issue criterion maps to cases and a task (table below); Archify artifact, browser and visual checks for the diagram.

### WA-1 · Seller declaration record

- **Outcome.** `/ads.txt` was published on 2026-12-02 for O1. This task records it: the line, the object's publication and read-back steps in the monetization runbook, and `/ads.txt` beside `/app-ads.txt` among the protected paths of the landing distribution, so the planned landing uploader and edge function leave it alone.
- **Acceptance.** Spec "Seller declaration"; `curl https://todayweather.ai/ads.txt` returns the line as `text/plain` and `/app-ads.txt` is unchanged (C7).
- **Checks.** Link check; read-back of both files.

### WA-2 · Document policy and bootstrap (no ads)

- **Outcome.** The build writes the bootstrap and the ad-free document policy into `index.html`; `/theme.js` stays a served file built from the same source. The template gains the bridge and reduced header policies. The preflight separates the hosting check (also used by the backup step) from the artifact-to-header compatibility check; the live smoke and the local preview follow (spec CS-1 to CS-3 and CS-5 for the ad-free build, CS-6 to CS-11).
- **Acceptance.** C5 for the ad-free build. The whole existing browser suite passes unchanged in behaviour: appearance without a flash, service worker install and update, offline shell, deep links. Unit tests cover every pair of CS-6 and CS-9, the header-change checks and both sequences of the spec, rollout and rollback from an ads release (CS-8), the backup check in each header state (CS-7), and a `release.json` without `ads`. Upload and rollback are exercised with stubbed AWS calls on both paths: the manual uploader and the guarded release workflow's script sequence (backup, upload, smoke), for an artifact without and with a document policy. A browser test serves a frozen copy of the shell from before this task (a small fixture: its `index.html`, `/theme.js`, service worker and precache list) behind the bridge header: it loads `/theme.js`, installs its service worker and starts offline.
- **Checks.** `npm run typecheck`, `npm test`, `npm run build:web`, `npm run test:e2e`. The policy cases (CS-3: bootstrap, lazy language chunk, service worker, blocked parser-inserted and unhashed inline scripts) run in Chromium, WebKit and Firefox in `.github/workflows/web.yml`, on pull requests and on the `master` push that produces the deployment candidate; the rest of the suite stays on Chromium. This adds two browser installs to PR CI; record the new time to feedback in `docs/development/ci-tiers.md`.
- **Production.** Operator, separately authorized, per the spec's rollout: Original to Bridge with the candidate's bootstrap hash, wait for the distribution, live smoke; upload the first artifact with a document policy; live smoke with `--expect-commit`. The header stays at Bridge until the ads release.
- **Replanning condition.** WebKit or Firefox blocks the module graph under `'strict-dynamic'`: return to the design (nonce at the edge, or a host allowlist) before any later task.

### WA-3 · Coordinate-free addresses and clean documents (no ads)

- **Outcome.** Spec AD-1 to AD-14: place keys, the `cleanAddress` list, the clean-document rule and the navigation helper. No ad code is needed: the rule is about addresses and documents.
- **Acceptance.** C2's address part: a saved coordinate place opens at `s_<key>`; an old `p_…` address of a saved place, a `/loc` link landing on a saved place and a saved preview arrive there by a document replacement that keeps the view, `pollutant` and `from=link`, and only after the preferences write completes; a place that cannot be stored stays an unsaved place, also after a reload; keys are derived from one per-browser salt and never stored (AD-1); an unknown key shows the unknown-place state; in-document navigation happens only within one kind of address, and every other move is a document load; two tabs agree on one salt; previews, sharing, "open in the app" links, notifications links and backup keep working, and the backup file has no key or salt.
- **Checks.** The unit tests the spec's Verification lists for `cleanAddress`, the derived keys and the salt, and the source check of the navigation helper, and the rollback case (AD-10): the preferences are rewritten the way the previous build rewrites them (known fields only), then the same address still resolves with the selected place and snapshots intact. Browser tests as listed under WA-3 in the spec's Verification, including the two-tab cases, the failed writes with a reload straight after each, the typed fragment and Back and Forward across the boundary. `web/e2e/deeplink.spec.ts` changes its two `p_…` address assertions to the `s_<key>` form and stays green; `specs/deeplink.md` describes the new landing address and the document loads.

### WA-4 · Ad module and the weather slot

- **Outcome.** `web/src/ads/` per the spec's design, including the visit registry and the route shell's hook; ad values, the release switch (`false`) and `release.json` `ads`; the ads document policy; the build directories of the spec's build table; the `weather` slot. With the fixture values and the stub, a reader sees the slot work end to end on the weather page, also for a saved coordinate place.
- **Acceptance.** BC-1 to BC-6; the allowed-address table and EL-1, EL-4 to EL-9; RQ-1 to RQ-3, RQ-5, RQ-7, RQ-8, RQ-10, RQ-11, and RQ-4 and RQ-9 for the events the weather page has; AD-13 with the stub running; LY-1 to LY-6; CS-4 and CS-5 for the ads build; C4.
- **Checks.** Unit tests for `config.ts` (BC-1 to BC-4), the upload tool's refusal of the fixture ID (BC-5), the workflow's switch script (BC-6), `eligibility.ts` and `visit.ts` (all of RQ-5 and RQ-9 to RQ-11 as registry behaviour, independent of a placement); the loader refuses to add the script outside a clean document. Browser cases as listed under WA-4 in the spec's Verification. The ad-free project asserts no ad script request on every page. The policy cases for the ads build (CS-4) run in Chromium, WebKit and Firefox.
- **CI.** `.github/workflows/web.yml` makes the builds of the spec's build table on pull requests and on `master`, uploads only `web/dist` as `web-static-dist`, passes the repository variables to the candidate build only on a `master` push, fails a `master` push whose `release.json` `ads` differs from the switch, and runs the candidate checks when the candidate has ads. The uploader refuses the fixture publisher ID (BC-5).

### WA-5 · Air and saved-places slots

- **Outcome.** The `air` and `places` slots, the light and dark unit choice, spacing in phone and desktop layouts, and a layout check that can see ads.
- **Acceptance.** EL-2, EL-3, EL-7; RQ-4 for pollutant and station changes; RQ-6; RQ-9 for search on saved places; LY-7 and LY-8; C1 and C3.
- **Checks.** Browser cases as listed under WA-5 in the spec's Verification, per placement and theme. `scripts/web-layout-check.mjs` gains the fixture ads build, the stub, a saved-places fixture and a scroll to each slot; it asserts the fill before it measures, and with a release flag it fails instead of skipping a browser that cannot start. The layout check runs before this pull request and before the ads release, with its result in the pull request and the release record.

### WA-6 · Consent entry and privacy text

- **Outcome.** The Settings row with its three outcomes; privacy text in seven languages; the WebApp section of the Korean, English and Japanese policy pages; the policy link with its language fallback.
- **Acceptance.** CP-3 to CP-6 in tests; the seven-language link check of CP-8 against the pages in the repository; C6. CP-1, CP-2 and CP-7 are checked in production after O2, in the ads release; CP-8's publication is a step of the ads release.
- **Checks.** Browser cases as listed under WA-6 in the spec's Verification; `web/test/i18n.test.ts` for the catalogs; link check of the policy pages. Before coding, confirm against Google's Privacy & messaging reference how a message is reopened, how it is previewed or tested, which marks identify a limited or non-personalized request, and whether the script holds ad requests until the answer; if it does not, add the hold to the loader with stub tests for it.
- **Production.** Publishing the policy pages is an operator step (the same hand upload the `/mobile/` pages use); AK approves the wording.

### WA-7 · Release documents

- **Outcome.** WebApp manual with ad screenshots (stub captures) and its PDF; `docs/webapp/specification.md` S13 and the monetization decision; `docs/architecture/web-client.md` advertising section rewritten from "not yet integrated"; `docs/operations/monetization.md` web section (units, values, the release switch, the production check); the static runbook (header states, the rollout and the four-step rollback, `ads` in `release.json`, the ads release); refreshed diagram.
- **Checks.** Manual verifier and visual check of the PDF; link check; Archify checks.

### Owner operations (AK)

| ID | Operation | State |
| --- | --- | --- |
| O1 | Apply for AdSense for Content with the Google account that owns AdMob; add `todayweather.ai`; verify ownership with `ads.txt`; request review | Done on 2026-12-02 on AK's instruction: the existing AdSense account had been deactivated for inactivity and was reactivated after AK approved accepting the current AdSense terms; the site was added, `ads.txt` was published and verified, and the review was requested. Google's answer is pending. |
| O2 | After approval: create the in-feed units (D7), keep Auto ads off, configure the European and US states messages in the seven languages | Before the ads release |
| O3 | Put the publisher and unit values into the repository variables and the local private inputs; take a snapshot | Before the ads release |
| O4 | Approve the privacy wording; authorize each header change, each production upload and the ads release | Per step |

Ads release (operator, after PR-7 and O1 to O4, each step separately authorized):

1. Policy pages: approved wording published, public addresses read back, in-app links checked (spec CP-8).
2. Header Bridge to Reduced (spec CS-8), live smoke.
3. A pull request sets `web/ads-release.json` to `true`; its merge is the `master` push whose run builds the candidate with the variables and passes the candidate checks.
4. Upload that artifact; live smoke with `--expect-commit`.
5. Production check of C7, with CP-7.

Turning ads off: a pull request sets the switch to `false` and its `master` push artifact is uploaded, or the last ad-free artifact with a document policy is uploaded again. The header can stay Reduced for either. Rolling back to an artifact from before WA-2 follows the spec's four steps.

## Coverage

| Criterion | Spec cases | Tasks |
| --- | --- | --- |
| C1 Placement | Allowed-address table, EL-1 to EL-9, LY-7 | WA-4, WA-5 |
| C2 Requests | RQ-1 to RQ-11, AD-1 to AD-14 | WA-3 (AD), WA-4, WA-5; production check in the ads release |
| C3 Layout | LY-1 to LY-8 | WA-4 (LY-1 to LY-6), WA-5 (LY-7, LY-8, layout check) |
| C4 No configuration, no ads | BC-1 to BC-6, EL-9, CP-6 | WA-4, WA-6 (CP-6) |
| C5 Policy | CS-1 to CS-11 | WA-2 (ad-free build, header states, tools), WA-4 (ads build) |
| C6 Consent and privacy | CP-1 to CP-8 | WA-6 (CP-3 to CP-6, CP-8's link check), O2 and the ads release (CP-1, CP-2, CP-7, CP-8's publication) |
| C7 Production | Seller declaration, production check | WA-1, WA-7, O1 to O4 |

## Feasibility evidence and open experiments

- **E1, done in part (2026-12-02).** Chromium 153 on local stand-in pages: the hash form of the strict policy, in the header or in a `meta` element with the reduced header, runs the bootstrap, a module graph with a dynamic import and the service worker, and admits third-origin resources added by trusted code; a parser-inserted script is blocked. Under the bridge header (today's policy plus the bootstrap hash) a document with the ad-free policy and a document without a policy both run with third-party scripts blocked, and an ads document runs with its ad script blocked. A document with a policy fails under today's header. WebKit and Firefox remain for WA-2.
- **E2, open.** The real ad script under the ads policy can be observed only on the approved production site (C7). If it reports a violation, widen the document policy in the next release; the header needs no change.
- **E3, open.** Whether Google approves the site. If it rejects it, WA-2 and WA-3 remain useful on their own; WA-4 to WA-7 stop before the ads release and the issue records the rejection reason.
- **E4, open.** Within the scope of D10, the production check reads the network log for any request to the ad network while an address that is not clean, and that the app, a link or a redirect produced, is open (spec Verification). The clean-document rule is meant to make this impossible; a request there is a defect to fix before ads stay on.

## Risks

| Risk | Handling |
| --- | --- |
| Site rejected as low-value or thin content | O1 first (D8); no ad code reaches production before approval; the rejection reason decides the next step |
| Header and artifact out of step during a rollout or rollback | The bridge header serves both artifact forms with scripts restricted; preflight CS-6, header-change checks CS-8, live smoke after each step |
| An ad shifts what the reader is looking at | Request one viewport early, no reserved height, LY-5 test; revisit the lead distance if the production check shows in-view fills |
| Saved places judged a navigation screen without content | The `places` unit is separate; leaving it out of `VITE_ADSENSE_UNITS` removes the slot without a code change (spec EL-3) |
| Accidental clicks near charts | Slot outside gesture areas with the panel gap (LY-6); Auto ads off |
| Automated traffic counted as invalid | Tests and live smoke never reach the ad network; production checks are view only |
| Looser policy in the ads build | Only the ads build opens images, frames and connections; `script-src` stays hash-based; the ad-free build keeps today's limits |
| Coordinates leak through another address | Only listed addresses are allowed, checked again before each request (EL-4, RQ-8); the ad script is added only in a document loaded at a clean address, and such a document's history holds clean addresses only (AD-9), with the typed fragment as the stated exception (D10); the production check reads the network log (E4) |
| Document loads at the boundary feel slower than in-app navigation | They occur only when entering or leaving a preview or an unsaved coordinate place, and once after arriving at an address with something extra in it; saved and catalog places are unaffected |
| An ads candidate is produced unnoticed | The tracked release switch and the workflow's comparison with `release.json` (BC-6) |
| A reader loses an ad for a visit after typing in search or a failed refetch | Accepted: a removed slot is not requested again without navigation (RQ-9) |
