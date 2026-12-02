# Plan: WebApp native ads with AdSense in-feed slots (#3277)

Consumes [issue #3277](https://github.com/WizardFactory/TodayWeather/issues/3277), the [intent](../intent/issue-3277.md) and the [spec](../specs/issue-3277.md) (case IDs BC, EL, AD, RQ, LY, CS, CP). Planned against `master` at `b27b44dd4` on 2026-12-02. This plan owns the decomposition; the issue owns task status. Nothing is implemented yet. AK authorized the AdSense application (O1) and this contract's PR up to pre-merge on 2026-12-02; each later task and every production change needs its own authorization.

## Repository facts that shape the split

- The WebApp is a static build served from S3 and CloudFront with no server. Its CSP is one response header. The template `infra/web/static/stack.json` holds the policy text and the local preview (`scripts/web-static-preview.mjs`) reads it from there; the upload preflight (`scripts/deploy-web-static.mjs`) reads the live CloudFront response headers policy; the live smoke (`scripts/web-live-smoke.mjs`) reads the header of the live response. Browser tests run the production bundle under the template policy and fail on any violation.
- The same `preflight` is called by the backup step (`scripts/web-release-snapshot.mjs`), which has no candidate, and the guarded release workflow (`.github/workflows/web-release.yml`) runs backup, upload and live smoke in that order.
- The service worker (`web/public/sw.js`) answers navigations from the network first and from the cached `index.html` only when the network fails.
- `web/src/transport-config.ts` and `web/vite.config.ts` already validate build-time values and write them to `release.json`; ad values follow the same pattern.
- The deployment candidate is the `web-static-dist` artifact of a `push` run of `.github/workflows/web.yml` on `master`; pull-request builds are never deployed. That workflow runs Chromium only. Production upload is a manual, separately authorized operator step ([runbook](../infra/web/static/README.md)).
- Coordinate places have the ID `p_<lat>_<lon>` (`packages/weather-core/src/index.ts`), used as the route segment in `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/Notifications.tsx` and parsed by `web/src/deeplink.ts`. `web/e2e/deeplink.spec.ts` asserts `p_…` addresses after a preview is saved.
- `restoreState` (`web/src/state.ts`) rebuilds each saved place from the fields it knows, and the app saves that state again after start, so an older build drops any field added to a place. The backup file is the preferences without the current-location entry, and import goes through `restoreState`.
- The weather views hourly, daily and overview are one component (`WeatherDetails` in `web/src/Weather.tsx`) scrolled to different sections; the air view is a separate component in the same page. `/locations` keeps its search text as component state on the same route.
- `web/src/main.tsx` renders under `React.StrictMode`; `/theme.js` is a parser-inserted script that the precache list, the route function and two tests name.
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
| D3 | Coordinates in addresses (AK, 2026-12-02) | Saved coordinate places get a coordinate-free address in this issue; unsaved ones and `/loc` previews keep their address, carry no ad and are kept apart from the ad script (spec AD). Until WA-3 ships, coordinate places show no ad, because the ad request would send the user's position to Google. | WA-3, WA-4 |
| D4 | CSP | The hash form of Google's strict policy, written into `index.html` by the build. The response header goes from today's policy through a bridge state to a reduced one, so scripts stay restricted during the transition and a rollback (spec CS). The ads build follows Google's example, including `'unsafe-eval'`; the ad-free build keeps today's limits. | WA-2, WA-4 |
| D5 | Turning ads off | Release an ad-free build. No remote switch and no remote configuration SDK; pages already open keep ads until they reload. | WA-7 |
| D6 | Measurement | AdSense reports only. No analytics SDK in the WebApp; adding AdSense earnings to `gtm/` is not part of this issue. | WA-7 |
| D7 | Themes | Two ad units per placement (light, dark), six in all. Giving the same pair to every placement works without a code change, at the cost of per-placement reports. | O2, WA-4 |
| D8 | Order | AdSense approval is requested first, because it is the capability everything depends on and can take weeks. Engineering tasks merge ad-free. The first production release with ad values comes last. | All |
| D9 | Where the values live | GitHub Actions repository variables, passed to the build only on `master` (push and manual dispatch), and a copy in `~/.config/todayweather/web/` with a private-inputs snapshot. Pull-request builds stay ad-free. | O3, WA-4 |

## User scenarios

| ID | User | Goal | Prerequisites | Steps | Expected | Failure path | Criteria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Reader | Read the forecast | Ads build, catalog place | Open hourly, scroll to the end; switch to daily and overview | One ad between the air summary and precipitation; it stays through the view switches; charts and tabs work | Unfilled or blocked: no gap, the page looks ad-free | C1, C2, C3 |
| S2 | Reader | Check air quality | Ads build | Open the air page, change pollutant and station, scroll | One ad after the hourly pollutant panel; no new request on the changes | No air data: empty state, no ad | C1, C2 |
| S3 | Reader | Pick a saved place | Ads build, saved places | Open saved places, type in search, clear it, open a place | Ad below the last place; none while searching; the opened page requests its own ad | No saved place: no ad | C1, C2 |
| S4 | Reader at the current location | Keep the position private | Ads build | Press current location; reload; open an old `p_…` bookmark | The address has no coordinates; the bookmark lands on the same place at its new address; ads appear | A `p_…` address of an unsaved place, or `/loc`: weather as today, no ad, and the ad script is not in that document. An `s_…` address from another browser: "select a place" | C2 |
| S5 | Reader | Stay on a page | Ads build, ad filled | Leave the tab for an hour, return, let data refresh, change theme and language | The same ad; no new request | — | C2 |
| S6 | Reader offline or with an ad blocker | Use the app | Ads build | Open pages offline or with the ad host blocked | Weather from snapshots as today; no ad, no gap, no message | — | C1, C3 |
| S7 | Visitor from the EEA | Choose about ad cookies | Ads build, message configured | Open a weather page; later open Settings, also without visiting an ad page first | Google's consent message appears; Settings offers "Ad privacy choices" and reopens it | No choice applies in the region: the row says so | C6 |
| S8 | Reader on any build | Understand what is collected | — | Open Help and Settings privacy text; follow the policy link | The in-app text names Google's ad script, its cookies and the opt-out in the reader's language; the policy page opens in Korean, English or Japanese | Another UI language: the English policy page | C6 |
| S9 | Operator | Ship without ads, or turn them off | — | Build without ad values; upload | No ad script, no consent message, no slot; `release.json` says `"ads": false` | Values half set or malformed: the build fails | C4 |
| S10 | Operator | Release and roll back safely | — | Bridge header; upload the first artifact with a document policy; later reduce the header; roll back to an artifact from before the change | Every step keeps scripts restricted and the app running; backup works in each header state | A pair of artifact and header that cannot run or would run without a script policy: the preflight refuses it | C5 |
| S11 | Operator | Confirm production | Site approved, units created | Open each placement in light and dark, view only; read the AdSense report | Filled ads, no CSP violation, impressions per unit | Rejected site: no ads release; the ad-free build stays | C7 |

C1 to C7 are the completion criteria of #3277 in their order.

## Tasks and PR map

Every PR targets `master` and merges ad-free: no ad values exist in the build until O3. Merge a PR's moved base into its branch before pushing.

| PR | Task | Purpose | Depends on | Owned scope |
| --- | --- | --- | --- | --- |
| PR-0 | WA-0 | This contract | — | `intent/`, `specs/`, `plans/issue-3277.md`, `docs/architecture/diagrams/web-ad-delivery.*`, its row in `docs/architecture/README.md`, the `.gitignore` entry for its local receipt |
| PR-1 | WA-1 | `ads.txt` record | O1 (done) | `specs/landing.md` protected paths, `docs/operations/monetization.md` web section (seller line, how it was published, read-back) |
| PR-2 | WA-2 | Document policy and bootstrap | PR-0 | `web/vite.config.ts`, `web/index.html`, `web/public/theme.js`, `web/public/sw.js` and `infra/web/static/route-request.js` (if `/theme.js` goes), `infra/web/static/stack.json` and README, `scripts/web-static-preview.mjs`, `scripts/web-live-smoke.mjs`, `scripts/deploy-web-static.mjs`, `scripts/web-release-snapshot.mjs`, `scripts/web-precache.mjs`, `.github/workflows/web.yml` and `web-release.yml`, their tests |
| PR-3 | WA-3 | Coordinate-free addresses | PR-0 | `web/src/state.ts`, route helpers and `resolvePlace`, `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/Notifications.tsx`, `web/src/deeplink.ts`, `web/e2e/deeplink.spec.ts` and other address assertions, `specs/deeplink.md`, `docs/architecture/web-client.md` |
| PR-4 | WA-4 | Ad module and the weather slot | PR-2 | `web/src/ads/` (new), the visit hook in the route shell, `web/vite.config.ts` (values, `release.json`, ads policy), `web/src/Weather.tsx` (one line), `web/e2e/` stub and fixture ads build, `scripts/deploy-web-static.mjs` (fixture ID refusal), `.github/workflows/web.yml` |
| PR-5 | WA-5 | Air and saved-places slots | PR-4 | `web/src/Weather.tsx` (air), `web/src/App.tsx` (saved places), `web/src/style.css`, `scripts/web-layout-check.mjs` and its fixtures |
| PR-6 | WA-6 | Consent entry and privacy text | PR-4 | `web/src/ads/loader.ts`, Settings and Help in `web/src/App.tsx`, `web/src/i18n/*`, `client/fastlane/privacy/*` (Korean, English, Japanese) |
| PR-7 | WA-7 | Release documents | PR-3, PR-5, PR-6 | `docs/webapp/` (manual, specification S13, testing), `docs/architecture/web-client.md`, `docs/operations/monetization.md`, `infra/web/static/README.md`, diagram refresh |

PR-2 and PR-3 are independent and may be built in parallel. PR-4 needs PR-2 for the policy and tolerates either order with PR-3, because its eligibility rule allows only catalog and `s_<key>` segments and the reload rule (AD-9) arrives with PR-4 if PR-3 has not merged it. PR-5 and PR-6 both extend PR-4 and touch different files except `web/src/App.tsx`; the second rebases on the first.

Critical path: O1 (approval, days to weeks) alongside PR-2 → PR-4 → PR-5 and PR-6 → PR-7 → O2, O3 → ads release.

### WA-0 · Contract (docs PR)

- **Outcome.** Intent, spec with numbered cases, this plan and the ad delivery diagram.
- **Checks.** Links resolve; every issue criterion maps to cases and a task (table below); Archify artifact, browser and visual checks for the diagram.

### WA-1 · Seller declaration record

- **Outcome.** `/ads.txt` was published on 2026-12-02 for O1. This task records it: the line, the object's publication and read-back steps in the monetization runbook, and `/ads.txt` beside `/app-ads.txt` among the protected paths of the landing distribution, so the planned landing uploader and edge function leave it alone.
- **Acceptance.** Spec "Seller declaration"; `curl https://todayweather.ai/ads.txt` returns the line as `text/plain` and `/app-ads.txt` is unchanged (C7).
- **Checks.** Link check; read-back of both files.

### WA-2 · Document policy and bootstrap (no ads)

- **Outcome.** The build writes the bootstrap and the ad-free document policy into `index.html`. The template gains the bridge and reduced header policies. The preflight separates the hosting check (also used by the backup step) from the artifact-to-header compatibility check; the live smoke and the local preview follow (spec CS-1 to CS-3 and CS-5 for the ad-free build, CS-6 to CS-11).
- **Acceptance.** C5 for the ad-free build. The whole existing browser suite passes unchanged in behaviour: appearance without a flash, service worker install and update, offline shell, deep links. Unit tests cover every pair of CS-6 and CS-9, the backup check in each header state (CS-7), and a `release.json` without `ads`. Upload and rollback are exercised with stubbed AWS calls on both paths: the manual uploader and the guarded release workflow's script sequence (backup, upload, smoke), for an artifact without and with a document policy.
- **Checks.** `npm run typecheck`, `npm test`, `npm run build:web`, `npm run test:e2e`. The policy cases (CS-3: bootstrap, lazy language chunk, service worker, blocked parser-inserted and unhashed inline scripts) run in Chromium, WebKit and Firefox in `.github/workflows/web.yml`, on pull requests and on the `master` push that produces the deployment candidate; the rest of the suite stays on Chromium. This adds two browser installs to PR CI; record the new time to feedback in `docs/development/ci-tiers.md`.
- **Production.** Operator, separately authorized, per the spec's rollout: Original to Bridge with the candidate's bootstrap hash, wait for the distribution, live smoke; upload the first artifact with a document policy; live smoke with `--expect-commit`. The header stays at Bridge until the ads release.
- **Replanning condition.** WebKit or Firefox blocks the module graph under `'strict-dynamic'`: return to the design (nonce at the edge, or a host allowlist) before any later task.

### WA-3 · Coordinate-free addresses (no ads)

- **Outcome.** Spec AD-1 to AD-8, AD-10 and AD-11. AD-9 needs the ad script and belongs to WA-4.
- **Acceptance.** C2's address part: a saved coordinate place opens at `s_<key>`; an old `p_…` address of a saved place and a `/loc` link landing on a saved place are replaced, keeping the view, `pollutant` and `from=link`; an unknown key shows the unknown-place state; previews, sharing, "open in the app" links, notifications links and backup keep working, and the backup file has no key.
- **Checks.** Unit tests for the keys record: creation, uniqueness, migration, the current-location entry, deletion and clearing; and the rollback case (AD-10): the preferences are rewritten the way the previous build rewrites them (known fields only), then the same address still resolves with the selected place and snapshots intact. Browser tests for AD-2 to AD-4 and AD-8 and the "open in the app" link of a coordinate place. `web/e2e/deeplink.spec.ts` changes its two `p_…` address assertions to the `s_<key>` form and stays green; `specs/deeplink.md` describes the new landing address.

### WA-4 · Ad module and the weather slot

- **Outcome.** `web/src/ads/` per the spec's design, including the visit registry and the route shell's hook; ad values and `release.json` `ads`; the ads document policy; the reload rule (AD-9); the `weather` slot. With ad values and the stub, a reader sees the slot work end to end on the weather page.
- **Acceptance.** BC-1 to BC-5; the allowed-address table and EL-1, EL-4 to EL-9; RQ-1 to RQ-11; LY-1 to LY-6; AD-9; CS-4 and CS-5 for the ads build; C4.
- **Checks.** Unit tests for `config.ts`, `eligibility.ts` (encoded coordinates, unexpected query parameters and fragments) and `visit.ts`. A second Playwright project builds with the fixture ad values into its own directory, serves it under the ads policy with the reduced header and routes the ad script to the stub; the default project keeps the ad-free build and asserts no ad script request on every page. Browser cases as listed in the spec's Verification, including leaving a page while the delayed stub loads and the AD-9 reload. The policy cases for the ads build (CS-4) run in Chromium, WebKit and Firefox.
- **CI.** Both projects run in `.github/workflows/web.yml` on pull requests and on `master`. Only `web/dist` is uploaded as `web-static-dist`; the workflow passes the repository variables to that build only on `master`, and the uploader refuses the fixture publisher ID (BC-5).

### WA-5 · Air and saved-places slots

- **Outcome.** The `air` and `places` slots, the light and dark unit choice, spacing in phone and desktop layouts, and a layout check that can see ads.
- **Acceptance.** EL-2, EL-3, EL-7; RQ-4 for pollutant and station changes; RQ-6; RQ-9 for search on saved places; LY-7 and LY-8; C1 and C3.
- **Checks.** Browser tests per placement and theme. `scripts/web-layout-check.mjs` gains the fixture ads build, the stub, a saved-places fixture and a scroll to each slot; it asserts the fill before it measures, and with a release flag it fails instead of skipping a browser that cannot start (spec Verification). The layout check runs before this pull request and before the ads release, with its result in the pull request and the release record.

### WA-6 · Consent entry and privacy text

- **Outcome.** The Settings row that reopens Google's message; privacy text in seven languages; the WebApp section of the Korean, English and Japanese policy pages; the policy link with its language fallback.
- **Acceptance.** CP-3 to CP-6 in tests; C6. CP-1, CP-2 and CP-7 are checked in production after O2, in the ads release.
- **Checks.** Stub reports a choice that can be reopened, or none, also when Settings is the first page; `web/test/i18n.test.ts` for the catalogs; link check of the policy pages. Before coding, confirm against Google's Privacy & messaging reference how a message is reopened, how it is previewed or tested, and whether the script holds ad requests until the answer; add the hold in the loader if it does not.
- **Production.** Publishing the policy pages is an operator step (the same hand upload the `/mobile/` pages use); AK approves the wording.

### WA-7 · Release documents

- **Outcome.** WebApp manual with ad screenshots (stub captures) and its PDF; `docs/webapp/specification.md` S13 and the monetization decision; `docs/architecture/web-client.md` advertising section rewritten from "not yet integrated"; `docs/operations/monetization.md` web section (units, values, turning ads off, the production check); the static runbook (header states and their order, `ads` in `release.json`, the ads release); refreshed diagram.
- **Checks.** Manual verifier and visual check of the PDF; link check; Archify checks.

### Owner operations (AK)

| ID | Operation | State |
| --- | --- | --- |
| O1 | Apply for AdSense for Content with the Google account that owns AdMob; add `todayweather.ai`; verify ownership with `ads.txt`; request review | Done on 2026-12-02 on AK's instruction: the existing AdSense account had been deactivated for inactivity and was reactivated after AK approved accepting the current AdSense terms; the site was added, `ads.txt` was published and verified, and the review was requested. Google's answer is pending. |
| O2 | After approval: create the in-feed units (D7), keep Auto ads off, configure the European and US states messages in the seven languages | Before the ads release |
| O3 | Put the publisher and unit values into the repository variables and the local private inputs; take a snapshot | Before the ads release |
| O4 | Approve the privacy wording; authorize each header change, each production upload and the ads release | Per step |

Ads release (operator, after PR-7 and O1 to O3): Bridge to Reduced (spec CS-8); a `master` run of the Web app workflow with the variables produces the candidate; upload; then the production check of C7 with CP-7. Turning ads off or rolling back: remove the variables and run the workflow on `master`, or upload the previous artifact; the header can stay Reduced for any artifact with a document policy.

## Coverage

| Criterion | Spec cases | Tasks |
| --- | --- | --- |
| C1 Placement | Allowed-address table, EL-1 to EL-9, LY-7 | WA-4, WA-5 |
| C2 Requests | RQ-1 to RQ-11, AD-1 to AD-11 | WA-3, WA-4, WA-5; production check in the ads release |
| C3 Layout | LY-1 to LY-8 | WA-4 (LY-1 to LY-6), WA-5 (LY-7, LY-8, layout check) |
| C4 No configuration, no ads | BC-1 to BC-5, EL-9, CP-6 | WA-4, WA-6 (CP-6) |
| C5 Policy | CS-1 to CS-11 | WA-2 (ad-free build, header states, tools), WA-4 (ads build) |
| C6 Consent and privacy | CP-1 to CP-7 | WA-6 (CP-3 to CP-6), O2 and the ads release (CP-1, CP-2, CP-7) |
| C7 Production | Seller declaration, production check | WA-1, WA-7, O1 to O4 |

## Feasibility evidence and open experiments

- **E1, done in part (2026-12-02).** Chromium 153 on local stand-in pages: the hash form of the strict policy, in the header or in a `meta` element with the reduced header, runs the bootstrap, a module graph with a dynamic import and the service worker, and admits third-origin resources added by trusted code; a parser-inserted script is blocked. Under the bridge header (today's policy plus the bootstrap hash) a document with the ad-free policy and a document without a policy both run with third-party scripts blocked, and an ads document runs with its ad script blocked. A document with a policy fails under today's header. WebKit and Firefox remain for WA-2.
- **E2, open.** The real ad script under the ads policy can be observed only on the approved production site (C7). If it reports a violation, widen the document policy in the next release; the header needs no change.
- **E3, open.** Whether Google approves the site. If it rejects it, WA-2 and WA-3 remain useful on their own; WA-4 to WA-7 stop before the ads release and the issue records the rejection reason.
- **E4, open.** Whether the loaded ad script sends a request on an in-app route change without a slot, in particular on Back to a `/loc` preview before the reload of AD-9. The production check reads the network log; a request there means unsaved coordinate places need coordinate-free addresses too.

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
| Coordinates leak through another address | Only listed addresses are allowed, checked again before each request (EL-4, RQ-8); a document that holds the ad script never shows a coordinate address (AD-9); the production check reads the network log (E4) |
| A reader loses an ad for a visit after typing in search or a failed refetch | Accepted: a removed slot is not requested again without navigation (RQ-9) |
