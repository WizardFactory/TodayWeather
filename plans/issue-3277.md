# Plan: WebApp native ads with AdSense in-feed slots (#3277)

Consumes [issue #3277](https://github.com/WizardFactory/TodayWeather/issues/3277), the [intent](../intent/issue-3277.md) and the [spec](../specs/issue-3277.md) (case IDs BC, EL, AD, RQ, LY, CS, CP). Planned against `master` at `b27b44dd4` on 2026-12-02. This plan owns the decomposition; the issue owns task status. Nothing is implemented yet. AK authorized the AdSense application (O1) and this contract's PR up to pre-merge on 2026-12-02; each later task and every production change needs its own authorization.

## Repository facts that shape the split

- The WebApp is a static build served from S3 and CloudFront with no server; the CSP is one response header whose single source is `infra/web/static/stack.json`, reused by `scripts/web-static-preview.mjs`, `scripts/web-live-smoke.mjs` and the upload preflight in `scripts/deploy-web-static.mjs`. Browser tests run the production bundle under that policy and fail on any violation.
- `web/src/transport-config.ts` and `web/vite.config.ts` already validate build-time values and write them to `release.json`; ad values follow the same pattern.
- The deployment candidate is the artifact of a `push` run on `master`; pull-request builds are never deployed. Production upload is a manual, separately authorized operator step ([runbook](../infra/web/static/README.md)).
- Coordinate places have the ID `p_<lat>_<lon>` (`packages/weather-core/src/index.ts`), used as the route segment in `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/Notifications.tsx` and parsed by `web/src/deeplink.ts`.
- The weather views hourly, daily and overview are one component (`WeatherDetails` in `web/src/Weather.tsx`) scrolled to different sections; the air view is a separate component in the same page.
- `web/src/main.tsx` renders under `React.StrictMode`; `/theme.js` is a parser-inserted script that the precache list and two tests name.
- `todayweather.ai` root objects (`/app-ads.txt`, `/mobile/*` policy pages from `client/fastlane/privacy/`) are published by hand and protected by the [landing spec](../specs/landing.md); the landing edge function is planned, not built.
- The repository is public. Ad identifiers stay out of Git ([private inputs](../docs/operations/private-inputs.md)); they are visible in any shipped bundle.
- PR CI must finish in minutes without secrets; slow and exact checks belong to release CI ([CI tiers](../docs/development/ci-tiers.md)).

## Decisions

Settled by AK: native ads in the WebApp (2026-12-02); coordinate-free addresses are part of this issue (D3, AK, 2026-12-02). AK left the other choices to the planner on 2026-12-02; they stand as written below unless AK changes one before the affected task starts.

| ID | Choice | Decision | Affects |
| --- | --- | --- | --- |
| D1 | Network and format | Google AdSense in-feed units. Only AdSense in-feed or in-article and Ad Manager native styles offer a content-styled web format; Ad Manager adds an account and usually a Google representative. | All |
| D2 | Placements | One slot per page on the weather page, the air page and saved places. None on nationwide views, warnings, shared-link previews or anywhere else (spec EL). | WA-4, WA-5 |
| D3 | Coordinates in addresses (AK, 2026-12-02) | Give coordinate places a coordinate-free address in this issue (spec AD). Until WA-3 ships, those pages show no ad, because the ad request would send the user's position to Google. | WA-3, WA-4 |
| D4 | CSP | The hash form of Google's strict policy, written into `index.html` by the build, with a reduced response header (spec CS). The ads build follows Google's example, including `'unsafe-eval'`; the ad-free build keeps today's limits. | WA-2, WA-4 |
| D5 | Turning ads off | Release an ad-free build. No remote switch and no remote configuration SDK; cached ads shells keep ads until they update. | WA-7 |
| D6 | Measurement | AdSense reports only. No analytics SDK in the WebApp; adding AdSense earnings to `gtm/` is not part of this issue. | WA-7 |
| D7 | Themes | Two ad units per placement (light, dark), six in all. Giving the same pair to every placement works without a code change, at the cost of per-placement reports. | O2, WA-4 |
| D8 | Order | AdSense approval is requested first, because it is the capability everything depends on and can take weeks. Engineering tasks merge ad-free. The first production release with ad values comes last. | All |
| D9 | Where the values live | GitHub Actions repository variables for the release build, a copy in `~/.config/todayweather/web/` with a private-inputs snapshot. | O3, WA-4 |

## User scenarios

| ID | User | Goal | Prerequisites | Steps | Expected | Failure path | Criteria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Reader | Read the forecast | Ads build, catalog place | Open hourly, scroll to the end; switch to daily and overview | One ad between the air summary and precipitation; it stays through the view switches; charts and tabs work | Unfilled or blocked: no gap, the page looks ad-free | C1, C2, C3 |
| S2 | Reader | Check air quality | Ads build | Open the air page, change pollutant and station, scroll | One ad after the hourly pollutant panel; no new request on the changes | No air data: empty state, no ad | C1, C2 |
| S3 | Reader | Pick a saved place | Ads build, saved places | Open saved places, type in search, clear it, open a place | Ad below the last place; none while searching; the opened page requests its own ad | No saved place: no ad | C1, C2 |
| S4 | Reader at the current location | Keep the position private | Ads build | Press current location; reload; open an old `p_…` bookmark | The address has no coordinates; the bookmark lands on the same place at its new address; ads appear | A `p_…` address of an unsaved place, or `/loc`: weather as today, no ad | C2 |
| S5 | Reader | Stay on a page | Ads build, ad filled | Leave the tab for an hour, return, let data refresh, change theme and language | The same ad; no new request | — | C2 |
| S6 | Reader offline or with an ad blocker | Use the app | Ads build | Open pages offline or with the ad host blocked | Weather from snapshots as today; no ad, no gap, no message | — | C1, C3 |
| S7 | Visitor from the EEA | Choose about ad cookies | Ads build, message configured | Open a weather page; later open Settings | Google's consent message appears; Settings offers "Ad privacy choices" and reopens it | Message not available: no row | C6 |
| S8 | Reader on any build | Understand what is collected | — | Open Help and Settings privacy text; follow the policy link | The text and the policy name Google's ad cookies and the opt-out, in the reader's language | — | C6 |
| S9 | Operator | Ship without ads, or turn them off | — | Build without ad values; upload | No ad script, no consent message, no slot; `release.json` says `"ads": false` | Values half set or malformed: the build fails | C4 |
| S10 | Operator | Release and roll back safely | Reduced header live | Upload the new artifact; roll back to the previous one | Both run; the preflight refuses the new artifact while the old header is live | — | C5 |
| S11 | Operator | Confirm production | Site approved, units created | Open each placement in light and dark, view only; read the AdSense report | Filled ads, no CSP violation, impressions per unit | Rejected site: no ads release; the ad-free build stays | C7 |

C1 to C7 are the completion criteria of #3277 in their order.

## Tasks and PR map

Every PR targets `master` and merges ad-free: no ad values exist in the build until O3. Merge a PR's moved base into its branch before pushing.

| PR | Task | Purpose | Depends on | Owned scope |
| --- | --- | --- | --- | --- |
| PR-0 | WA-0 | This contract | — | `intent/`, `specs/`, `plans/issue-3277.md`, `docs/architecture/diagrams/web-ad-delivery.*`, its row in `docs/architecture/README.md`, the `.gitignore` entry for its local receipt |
| PR-1 | WA-1 | `ads.txt` | O1 (publisher ID) | `specs/landing.md` protected paths, `docs/operations/monetization.md` web section (seller line, upload and read-back steps) |
| PR-2 | WA-2 | Document policy and bootstrap | PR-0 | `web/vite.config.ts`, `web/index.html`, `web/public/theme.js`, `infra/web/static/stack.json` and README, `scripts/web-static-preview.mjs`, `scripts/web-live-smoke.mjs`, `scripts/deploy-web-static.mjs`, `scripts/web-precache.mjs`, their tests |
| PR-3 | WA-3 | Coordinate-free addresses | PR-0 | `web/src/state.ts`, route helpers and `resolvePlace`, `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/Notifications.tsx`, `web/src/deeplink.ts`, tests, `docs/architecture/web-client.md` |
| PR-4 | WA-4 | Ad module and the weather slot | PR-2 | `web/src/ads/` (new), `web/vite.config.ts` (values, `release.json`, ads policy), `web/src/Weather.tsx` (one line), `web/e2e/` stub and ads-build project, `.github/workflows/web.yml` |
| PR-5 | WA-5 | Air and saved-places slots | PR-4 | `web/src/Weather.tsx` (air), `web/src/App.tsx` (saved places), `web/src/style.css`, layout check |
| PR-6 | WA-6 | Consent entry and privacy text | PR-4 | `web/src/ads/loader.ts`, Settings and Help in `web/src/App.tsx`, `web/src/i18n/*`, `client/fastlane/privacy/*` |
| PR-7 | WA-7 | Release documents | PR-3, PR-5, PR-6 | `docs/webapp/` (manual, specification S13, testing), `docs/architecture/web-client.md`, `docs/operations/monetization.md`, `infra/web/static/README.md`, diagram refresh |

PR-2 and PR-3 are independent and may be built in parallel. PR-4 needs PR-2 for the policy and tolerates either order with PR-3, because its eligibility rule already excludes coordinate addresses. PR-5 and PR-6 both extend PR-4 and touch different files except `web/src/App.tsx`; the second rebases on the first.

Critical path: O1 (approval, days to weeks) alongside PR-2 → PR-4 → PR-5 and PR-6 → PR-7 → O2, O3 → ads release.

### WA-0 · Contract (docs PR)

- **Outcome.** Intent, spec with numbered cases, this plan and the ad delivery diagram.
- **Checks.** Links resolve; every issue criterion maps to cases and a task (table below); Archify artifact, browser and visual checks for the diagram.

### WA-1 · Seller declaration

- **Outcome.** The `ads.txt` line and its publication are documented, and `/ads.txt` is listed with `/app-ads.txt` among the protected paths of the landing distribution, so the planned landing uploader and edge function leave it alone. The upload to `todayweather.ai` is an operator step.
- **Acceptance.** Spec "Seller declaration"; after the upload, `curl https://todayweather.ai/ads.txt` returns the line as `text/plain` and `/app-ads.txt` is unchanged (C7).
- **Checks.** Link check; read-back of both files after the upload.

### WA-2 · Document policy and bootstrap (no ads)

- **Outcome.** The build writes the bootstrap and the ad-free document policy into `index.html`; the header is reduced; preview, live smoke and upload preflight follow (spec CS-1 to CS-3, CS-5 to CS-8).
- **Acceptance.** C5 for the ad-free build. The whole existing browser suite passes unchanged in behaviour: appearance without a flash, service worker install and update, offline shell, deep links.
- **Checks.** `npm run typecheck`, `npm test`, `npm run build:web`, `npm run test:e2e`. PR CI runs Chromium; a policy spec (bootstrap, lazy language chunk, service worker, blocked parser-inserted script) also runs in WebKit and Firefox in release CI, which reruns the PR checks.
- **Production.** Operator, separately authorized: apply the reduced header, then upload the first artifact with a document policy; live smoke with `--expect-commit`. A rollback artifact from before this task runs under the reduced header.
- **Replanning condition.** WebKit or Firefox blocks the module graph under `'strict-dynamic'`: return to the design (nonce at the edge, or a host allowlist) before any later task.

### WA-3 · Coordinate-free addresses (no ads)

- **Outcome.** Spec AD-1 to AD-8.
- **Acceptance.** C2's address part: a saved coordinate place opens at `s_<key>`; an old `p_…` address of a saved place is replaced; previews, deep links, sharing, notifications links and backup keep working.
- **Checks.** Unit tests for key creation, migration, export and import; browser tests for AD-2 to AD-4 and the "open in the app" link of a coordinate place; `web/e2e/deeplink.spec.ts` stays green.
- **Compatibility.** The stored state change is additive. Confirm that the previous build restores a state that carries keys (rollback), as it does for unknown display themes; if its validation rejects the field, store keys under a separate key instead.

### WA-4 · Ad module and the weather slot

- **Outcome.** `web/src/ads/` per the spec's design; ad values and `release.json` `ads`; the ads document policy; the `weather` slot. With ad values and the stub, a reader sees the slot work end to end on the weather page.
- **Acceptance.** BC-1 to BC-4; EL-1, EL-4 to EL-9; RQ-1 to RQ-8; LY-1 to LY-6; CS-4; C4.
- **Checks.** Unit tests for `config.ts` and `eligibility.ts`. A second Playwright project builds with fixture ad values (`ca-pub-0000000000000000`, fixture slots), serves it under the ads policy and routes the ad script to the stub; the default project keeps the ad-free build and asserts no ad script request on every page. Fixture values never reach a deployable artifact: the release workflow reads only repository variables.
- **CI.** Both projects run in PR CI (one extra build, Chromium).

### WA-5 · Air and saved-places slots

- **Outcome.** The `air` and `places` slots, the light and dark unit choice, spacing in phone and desktop layouts.
- **Acceptance.** EL-2, EL-3, EL-7; RQ-4 for pollutant and station changes; RQ-6; LY-7; C1 and C3.
- **Checks.** Browser tests per placement and theme; `npm run test:layout` with the ads build and a filled stub (release CI and before the PR, as the test guide prescribes for layout changes).

### WA-6 · Consent entry and privacy text

- **Outcome.** The Settings row that reopens Google's message; privacy text in seven languages; the policy pages; a privacy policy link in Settings and Help.
- **Acceptance.** CP-3 to CP-6; C6.
- **Checks.** Stub reports a reopenable choice or none; `web/test/i18n.test.ts` for the catalogs; link check of the policy pages. Confirm the reopen API against Google's Privacy & messaging JavaScript reference before coding.
- **Production.** Publishing the policy pages is an operator step ([landing release recipe](../plans/landing.md)); AK approves the wording.

### WA-7 · Release documents

- **Outcome.** WebApp manual with ad screenshots (stub captures) and its PDF; `docs/webapp/specification.md` S13 and the monetization decision; `docs/architecture/web-client.md` advertising section rewritten from "not yet integrated"; `docs/operations/monetization.md` web section (units, values, turning ads off, the production check); the static runbook (header order, `ads` in `release.json`); refreshed diagram.
- **Checks.** Manual verifier and visual check of the PDF; link check; Archify checks.

### Owner operations (AK)

| ID | Operation | When |
| --- | --- | --- |
| O1 | Apply for AdSense for Content with the Google account that owns AdMob; add `todayweather.ai`; verify ownership with `ads.txt` (WA-1 upload); request review | Now; independent of engineering |
| O2 | After approval: create the in-feed units (D7), keep Auto ads off, configure the European and US states messages in the seven languages | Before the ads release |
| O3 | Put the publisher and unit values into the repository variables and the local private inputs; take a snapshot | Before the ads release |
| O4 | Approve the privacy wording; authorize the header change (WA-2), each production upload and the ads release | Per step |

Ads release (operator, after PR-7 and O1 to O3): build on `master` with the variables, upload, then the production check of C7. Rollback: upload the previous ad-free artifact.

## Coverage

| Criterion | Spec cases | Tasks |
| --- | --- | --- |
| C1 Placement | EL-1 to EL-9, LY-7 | WA-4, WA-5 |
| C2 Requests | RQ-1 to RQ-8, AD-1 to AD-8 | WA-3, WA-4, WA-5 |
| C3 Layout | LY-1 to LY-8 | WA-4, WA-5 |
| C4 No configuration, no ads | BC-1 to BC-4, EL-9, CP-6 | WA-4 |
| C5 Policy | CS-1 to CS-8 | WA-2, WA-4 |
| C6 Consent and privacy | CP-1 to CP-6 | WA-6, O2 |
| C7 Production | Seller declaration, production check | WA-1, WA-7, O1 to O4 |

## Feasibility evidence and open experiments

- **E1, done in part (2026-12-02).** Chromium 153 on local stand-in pages: the hash form of the strict policy, in the header or in a `meta` element with the reduced header, runs the bootstrap, a module graph with a dynamic import and the service worker, and admits third-origin resources added by trusted code; a parser-inserted script is blocked; the current artifact runs under the reduced header; the new artifact fails under the current header. WebKit and Firefox remain for WA-2.
- **E2, open.** The real ad script under the ads policy can be observed only on the approved production site (C7). If it reports a violation, widen the document policy in the next release; the header needs no change.
- **E3, open.** Whether Google approves the site. If it rejects it, WA-2 and WA-3 remain useful on their own; WA-4 to WA-7 stop before the ads release and the issue records the rejection reason.

## Risks

| Risk | Handling |
| --- | --- |
| Site rejected as low-value or thin content | O1 first (D8); no ad code reaches production before approval; the rejection reason decides the next step |
| Header and artifact out of step during WA-2's rollout | Fixed order, preflight CS-6, live smoke after each step |
| An ad shifts what the reader is looking at | Request one viewport early, no reserved height, LY-5 test; revisit the lead distance if the production check shows in-view fills |
| Saved places judged a navigation screen without content | The `places` unit is separate; leaving it out of `VITE_ADSENSE_UNITS` removes the slot without a code change (spec EL-3) |
| Accidental clicks near charts | Slot outside gesture areas with the panel gap (LY-6); Auto ads off |
| Automated traffic counted as invalid | Tests and live smoke never reach the ad network; production checks are view only |
| Looser policy in the ads build | Only the ads build opens images, frames and connections; `script-src` stays hash-based; the ad-free build keeps today's limits |
| Coordinates leak through another address | EL-4 is address-based and tested with recorded request addresses (RQ-8), independent of how the address was produced |
