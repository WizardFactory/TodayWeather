# Delivering the forecast information review

[Issue #3464](https://github.com/WizardFactory/TodayWeather/issues/3464) · [Intent](../intent/issue-3464.md) · [Spec and S1–S5](../specs/issue-3464.md) · [Comparison evidence](../docs/evidence/ux/forecast-review-2026-12-14/README.md)

**Current gate: AK review of stage 3.** Strategy A was selected on 2026-12-15. Do not start stage 4 from this document. Record the owner's decisions and recheck the field coverage before authorizing implementation. Keep #3464 as the outcome. The tasks below are internal handoffs. No new tracker items or changes to #3374 are implied.

## Stages 1–3

1. **Inventory.** Compare pre-integration master at e70fe43e7 with integration at 2630b4f46. Map the current header, previous-day curve, weather intervals, air clock, historical days and navigation in the [architecture guide](../docs/architecture/forecast-information.md).
2. **Placement.** Compare existing priority selection with regional eligibility and the banner rule. Record what should merge, move, remain actionable or stay separate. Keep MN and FC requirements active until the replacement is approved.
3. **Owner review.** Compare the same nine locations in both tabs, including all seven UI languages. Use the nine examples as earlier evidence. Review the updated [21 countries and DEFAULT](../specs/issue-3464-markets.md), Korean server precedence, warning and air priority, distinct topics in Dallas, Hourly controls and the Daily comparison. For each item, record accept, revise or defer with rationale. Explicitly separate approval of the header from the optional changes below it. Testing users, shipping copy and final accessibility verification are still outstanding.

## Branch and review boundaries

The integration owner maintains `integration/2613-localization` and [#3374](https://github.com/WizardFactory/TodayWeather/pull/3374). Use `docs/3464-forecast-information` for stages 1–3 and approved amendments. Once reviewed and authorized, target that integration branch. Cut each subsequent branch from the updated integration tip. Recheck the base, no automatic synchronization or history rewrite. Keep skill distribution in its own tooling change based on master.

| Task and intended PR | Depends on | Owned result and verification |
| --- | --- | --- |
| A · design record, docs/3464-forecast-information | AK stage 3 decisions for final acceptance | Inventory, dated evidence, intent, spec and plan. Reconcile each accepted decision with the affected #2613 requirements. Check sources, links and screenshot hashes. |
| A1 · reconciliation, merge/3464-master-into-2613 | A plus authority for stage 4 | Merge current master into a new branch based on the integration tip. Resolve and verify both sets of behavior together as described below. |
| B · common selection, feat/3464-summary-priority | A1 | One contract owner checks Korean and overseas source fields, then maintains selection scenarios and expected outcomes shared across clients. Cover S1–S5, MN-5…8, FC and SC cases. Review the data decision below. A preparation-only PR must leave all current consumers working. |
| C · presentation, feat/3464-forecast-presentation | B | WebApp, iOS and Android owners wire the agreed rules into both tabs, preserve detail routes, remove competing highlights, and deliver only approved chart changes. Own translations, large text, focus and reading order. Verify S1–S5 and compare identical fixtures across clients. Keep shared fixture edits with B's owner. |
| D · final candidate, existing #3374 | C integrated and checks renewed | Integration owner checks the new test merge with current master, compares all 48 city pairs, records regressions and rechecks affected release workflows on the proposed revision. A master merge and deployment are separate decisions. |

## One combined candidate

On 2026-12-16 the read-only `git merge-tree --write-tree --name-only` rehearsal between master `85b6c7ef1` and integration `2630b4f46` reported **17 conflicting paths**. [#3480](https://github.com/WizardFactory/TodayWeather/pull/3480) is already on master. Copying version metadata alone would omit the behavior. The earlier clean merge check and hosted results cover older revisions.

After AK's review, refresh both tips and rehearse again. Keep strategy A. Start A1 from integration and merge the full master history there. Preserve both parents through reconciliation. Review the resulting diff against each parent including auto-merged files. Never resolve a whole side by default. Return A1 to integration through review, retaining master ancestry. If intermediate presentation would reintroduce duplicate messages, stack B and C on A1 and return the reviewed set together. No standalone release from a work branch.

| Area | Rehearsal conflicts | Preserve together and test |
| --- | --- | --- |
| server1 · 2 | `kmaForecastNarrativeResponse.js`, `gateway.js` | Korean eligibility, ranking, PTY timing, legacy compatibility and ordered expiry alongside language negotiation, requested units, translated warnings and optional coordinate providers. Test both DB modes, non-Korean KR and overseas payloads. Inspect cache variation, cookies, validators and conditional responses across locales and evidence deadlines. |
| Web · 4 | `Weather.tsx`, `api.ts`, `direct-api.ts`, `review-2616.test.ts` | Direct and proxied request identity, PWA and desktop presentation, both tabs, fallback, detail actions, expiry and locale switch. Prevent a second strip. |
| iOS · 5 | `WeatherRepository.swift`, `ShareMessage.swift`, `routes.json`, `WeatherShare.swift`, `WeatherScreens.swift` | Request keys, route fixtures, valid rows and actions, share at tap time, localized units, three/four-tab navigation, warning refresh and selected-hour context. |
| Android · 5 | `TestRunner.kt`, `MainActivity.kt`, `WeatherTab.kt`, `WeatherRepository.kt`, `routes.json` | Retain both test registrations and route expectations. Check matching headers, actions, sharing, resume, locale and place switches, regional units and navigation. |
| Architecture · 1 | `docs/architecture/mobile-api.md` | Document both contracts and the boundary between them. Follow repository diagram rules for changes to response or route behavior. |

Before #3374 lands, record master, integration and the exact test merge SHAs. Verify the reconciled integration tip contains both reviewed histories with `git merge-base --is-ancestor` for each pinned parent. Repeat the checks for the final test merge with the then-current master. Re-run impacted checks after any tip moves. Ancestry alone cannot prove the behavior survived. Require the same semantic winners on that revision for all 22 profiles, both tabs, both Web modes and both native apps. Test supported sharing, older clients against the new server, new clients against legacy responses and disabled providers. Keep the release decision separate.

## Handoff checks for stage 4

- **B, facts and fallback.** Trace the domestic and world summary producers in server1, the web policy and both native domain models. Record which messages expose identity, times, area and actions independently of prose. Check older payloads, absent metadata and disagreeing sources. If additional metadata is necessary, obtain a reviewed additive contract and affected architecture and diagram updates before changing server1. Avoid provider calls in fixtures. A string parser is not an acceptable substitute.
- **B, selection.** Freeze the clock and input units. Exercise Busan plus a second active warning, expiry while open and after sleep, a late response after a city switch, stale Korean dates, unmarked fallback, identical readings in two formats and a third eligible topic after deduplication. Test normal, unsupported and failed responses. Verify that changing country of observation and UI language independently gives expected results.
- **C, presentation.** Use the same ordered facts in Hourly and Daily. Inspect non-Korean navigation without an Air tab, a warning with no usable detail URL, long names, large fonts, desktop keyboard access and screen readers. Check midnight and daylight transitions, yesterday's comparison, missing historical rain and continuous access to three-day detail. If chart changes are deferred, test existing behavior and keep the deferred findings visible.
- **D, evidence.** Run fast offline contract, client and snapshot checks on each PR. Use the [CI tiers](../docs/development/ci-tiers.md) for the heavier simulator, emulator and browser runs. Recapture each city with recorded locale, local time, data source, revision and viewport. Compare with the retained evidence and classify any unrelated failures separately. A prior hosted run on c4799b0dc does not attest to a new candidate.

No implementation handoff is ready while the owner gate is open. A rejected presentation should return to stage 3 with the affected city comparisons refreshed. Keep the integration tip available for other reviewed changes.
