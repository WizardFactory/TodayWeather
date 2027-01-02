# Delivering the forecast information review

[Issue #3464](https://github.com/WizardFactory/TodayWeather/issues/3464) · [Intent](../intent/issue-3464.md) · [Spec and S1–S5](../specs/issue-3464.md) · [Comparison evidence](../docs/evidence/ux/forecast-review-2026-12-14/README.md)

**January 1, 2027.** AK authorized the C consumer build against the reviewed B baseline and frozen presentation cases. D still owns combined verification and any release decision. Strategy A was selected on December 15, 2026. Keep #3464 as the outcome. The tasks below are internal handoffs. No new tracker items or changes to #3374 are implied.

## Stages 1–3

1. **Inventory.** Compare pre-integration master at e70fe43e7 with integration at 2630b4f46. Map the current header, previous-day curve, weather intervals, air clock, historical days and navigation in the [architecture guide](../docs/architecture/forecast-information.md).
2. **Placement.** Compare existing priority selection with regional eligibility and the banner rule. Record what should merge, move, remain actionable or stay separate. Keep MN and FC requirements active until the replacement is approved.
3. **Owner review.** Compare the same nine locations in both tabs, including all seven UI languages. Use the nine examples as earlier evidence. Review the updated [21 countries and DEFAULT](../specs/issue-3464-markets.md), Korean server precedence, warning and air priority, distinct topics in Dallas, Hourly controls and the Daily comparison. For each item, record accept, revise or defer with rationale. Explicitly separate approval of the header from the optional changes below it. Testing users, shipping copy and final accessibility verification are still outstanding.

## Stage 3 review sequence · December 19

Keep one issue and the existing A–D map. The following are review steps inside A. The [page brief](../specs/issue-3464-page-review.md) contains the seven decisions, page hierarchy, test prompts and negative cases. Use the [earlier inventory](../docs/architecture/forecast-information.md) for what exists and the [country examples](../specs/issue-3464-markets.md) for controlled inputs. Freeze place, local clock, provider scope, viewport, unit and language across each comparison. Mark mock copy separately from a provider response.

| Step | Depends on | Owner and bounded output | Check before moving on |
| --- | --- | --- | --- |
| A.1 · Evidence | Inventory | Review owner maps both tabs from header to attribution, using the December 15 first views, December 16 full scroll, and changes through master `9b89ee3bf`. | Account for all 48 city pairs and nine expanded pairs. Confirm hourly and daily coverage, source gaps, conflicting units and all six findings in the brief. |
| A.2 · Hourly | A.1 | Hourly designer prepares comparison frames for H1–H4. Cover the initial screen, expanded wind, an off-grid event, previous-day pairing and return. Keep the existing switcher as the control. | T2, T3 and T7. A 07:00 gust survives even without a 07:00 temperature. The period, wind, apparent value and prior-day line remain identifiable. |
| A.3 · Daily | A.1 | Daily designer prepares D1–D3 default, past, selected future, empty and large-text states. Compare the selected-date dialog with inline expansion and retain the existing range list as a control. | T4, T5 and T8. Tomorrow remains discoverable. Close back to the original focus and scroll position. Separate measured zero, missing forecasts and approximate amounts. Exact range, probability, amount, pollen and UV survive removal of a repeated row. |
| A.4 · Shared paths | A.1 | Interaction owner defines shared labels and one return contract for warning, air, portal, search, sharing and navigation from both tabs. Include the header's valid, expired and legacy states. | T1, T6, T9, T10. Show an in-place air path with no fourth tab or winning air message. Handle unsupported feeds without inventing an all-clear. |
| A.5 · Comparison and study | A.2 + A.3 + A.4 | Review owner joins the frames into a non-shipping walkthrough, checks all ten tasks and runs the protocol below with actual readers when available. Only this owner updates the shared comparison and issue plan. | Record each observed answer separately from a forecast-data check or an expert prediction. Rework any path that hides a warning, misstates history, or loses the selected city or time. |
| A.6 · AK decision | A.5 evidence and stated limits | AK reviews the four decisions below. Coordinator records accepted, revise or defer, reason and any missing evidence. | No implicit approval from a draft, a screenshot count or an automated test. Explicit stage 4 authorization is required before A1. |

**Critical path.** A.1 → the longest of A.2, A.3 and A.4 → A.5 → A.6 → A1 → B → C → D. A.2–A.4 can prepare independent scenarios now. One reviewer reconciles the shared language and entry points. A diagram is sufficient to review the order. Proving interaction requires a navigable prototype. No app, server, tracker or integration writes belong to A.2–A.5.

### Evidence status on December 19

A.1 is recorded for the archived screens. A.2 and A.3 have a [focused walkthrough](../specs/issue-3464-page-review.md#two-interactions-to-review-first) using Dallas and Seoul. A local standalone illustration checked 06:00 → 07:00 versus 06:00 → 09:00, wind expansion, a time picker, chart and date picker entry, Dec 16 → Dec 17, Dec 13 history, dialog and inline dismissal. Browser checks covered a desktop view, the dialog at 393 px and wind access at 320 px. They do not establish reader success or shipped-client behavior. The city switch is a review control.

Next, complete A.2–A.4 with the missing states, including the current switcher as control, previous-day traversal, accessible alternatives, locale changes and three-tab air return. For A.5 use an unprompted version without walkthrough answers. AK can revise the two early examples before the remaining frames. No stage 4 decision has been made.

### December 28 source and air checks

Review the [master delta](../specs/issue-3464-master-delta.md#december-28-source-reconciliation--master-a20242170) and the [same-city matrix](../specs/issue-3464-page-review.md#proposed-same-city-air-review-matrix--december-28) alongside A.1–A.5. Check each normal, poor, future worsening, current-only, unavailable, concurrent alert and past-day case against its source, scale, location and time. Exercise the missing-air negative case and return on both three- and four-tab paths. Compare stable placement with varying emphasis without adding national air weighting. The Madrid control covers Web regional keys only. Native parity and reader outcomes remain unverified. AK A.6 and stage 4 remain pending.

### What to test with readers

1. Start with a short open grouping exercise. Use separate cards for apparent temperature, wind, gust, rain probability, amount, previous observation, air reading, air trend, UV, WBGT, pollen and alert area. Ask which items belong together, where the reader expects to find them and what they would call each group. Do not supply the proposed section titles first.
2. Compare the existing #2613 tree and the proposed tree using [T1–T10](../specs/issue-3464-page-review.md#evidence-checks-and-path-tests). Counterbalance starting order and use equivalent cities where a repeated answer would give away the route. Test an unfamiliar user, a frequent weather reader and someone who relies on enlarged text or assisted navigation. Include both three- and four-tab contexts. Use representative native-language readers before claiming localized labels work. No recruiting or publication is authorized by this plan.
3. On the prototype, measure actual first choice, answer, wrong turns, scroll direction, return and whether the user needed a hint. Before testing an aid, ask the reader to explain yesterday's values and a time between ticks. Keep raw counts by task and locale. No observations means untested. Small samples are formative only.
4. If a user confuses predicted with measured rain, cannot reach the warning area or returns to the wrong place, revise that path and repeat the same task. Inspect any loss of a working route in the control before recommending removal. If reader evidence is unavailable, mark that gap for AK and retain the current route until the affected decision is explicitly settled.

### Decisions for AK

| Decision | Recommended comparison | If deferred |
| --- | --- | --- |
| Summary | Two messages with their actions, same across both tabs, preserving the Korean pair. Test the overseas weather and air qualifications separately. | Preserve the current approved contract. Do not remove the only warning entry. |
| Hourly | Chart plus one labelled expansion and linked exact times versus chart-replacing metric lists. | Keep existing metrics reachable. Do not delete the switcher in isolation. |
| Daily | Three dates immediately under the chart. Review the dialog for one date first, then compare inline expansion. Test previous and next dates, dismissal and return. | Retain the existing date list and paths. Preserve historical meaning in either design. |
| Air and return | Compact source and time plus one detail route from either tab, with three- and four-tab behavior. | Keep existing detail entry and timing. Hold any dependent removal that would orphan air, pollen or a bulletin. |

### Trace into the existing implementation units

| Review evidence | Contract owner B | Delivery owner C and integration owner D |
| --- | --- | --- |
| S1–S3, S5 · T1, T9 | Validate identity, matching area, expiry, city change, language, disabled providers and server fallback. | Verify one header, detail, list, refresh, share and return. Reconcile MN-4–8, FC-1–2, FC-8–9, SC-3–4 and PL-6 before replacing placements. |
| S2, S4 · Q1–Q5 · T2, T3, T7, T8 | Supply canonical units, actual instants, interval bounds, wind kind, source granularity, missing and repeated hours. | Compare H1–H4 to FC-3–6, FC-9, SC-5 and SC-7. Preserve no-fetch behavior, primary and accessible equivalents, and the same local selection after return. |
| S4–S5 · Q4, Q5, Q7 · T4, T5, T8 | Supply stable dates, evidence types, zero and missing cases, precision, partial days, pollen date basis and attribution. | Verify D1–D3 against FC-7, PL-1–4, PL-6, SC-5 and SC-7. Test the approved design with two and three available dates and large text. |
| S3–S5 · Q6 · T6, T9, T10 | Bind current and forecast air to place, station or model, scale, issue time and valid period. | Verify TB-1–8, RG-1–6, MN-1–4, PL-5, SC-1–2 and SC-6. Recheck FC-10 and SC-8 across **all** paths, including keyboard, VoiceOver and TalkBack. |

B owns shared fixtures and compatibility. C owns the consuming Web PWA and desktop, Swift and Kotlin changes and replaces old paths only where accepted. D verifies the exact combined revision, including the prior #3483 and #3513 behavior. New data needs, a change of source granularity or a conflicting master update reopen the corresponding evidence step. The stage 3 review record remains the source for A.6. The January 1 authorization applies to C.

## Branch and review boundaries

The integration owner maintains `integration/2613-localization` and [#3374](https://github.com/WizardFactory/TodayWeather/pull/3374). Use `docs/3464-forecast-information` for stages 1–3 and approved amendments. Once reviewed and authorized, target that integration branch. Cut each subsequent branch from the updated integration tip. Recheck the base, no automatic synchronization or history rewrite. Keep skill distribution in its own tooling change based on master.

| Task and intended PR | Depends on | Owned result and verification |
| --- | --- | --- |
| A · design record, docs/3464-forecast-information | AK stage 3 decisions for final acceptance | Inventory, dated evidence, intent, spec and plan. Reconcile each accepted decision with the affected #2613 requirements. Check sources, links and screenshot hashes. Follow A.1–A.6 for the stage 3 decision. |
| A1 · reconciliation, merge/3464-master-into-2613 | A plus authority for stage 4 | Merge current master into a new branch based on the integration tip. Resolve and verify both sets of behavior together as described below. |
| B · common selection, feat/3464-summary-priority | A1 | One contract owner checks Korean and overseas source fields, then maintains selection scenarios and expected outcomes shared across clients. Cover S1–S5, MN-5…8, FC and SC cases. Review the data decision below. A preparation-only PR must leave all current consumers working. |
| C · presentation, feat/3464-forecast-presentation | B | WebApp, iOS and Android owners wire the agreed rules into both tabs, preserve detail routes, remove competing highlights, and deliver only approved chart changes. Own translations, large text, focus and reading order. Verify S1–S5 and compare identical fixtures across clients. Keep shared fixture edits with B's owner. |
| D · final candidate, existing #3374 | C integrated and checks renewed | Integration owner checks the new test merge with current master, compares all 48 city pairs, records regressions and rechecks affected release workflows on the proposed revision. A master merge and deployment are separate decisions. |

## One combined candidate

On 2026-12-16 the read-only `git merge-tree --write-tree --name-only` rehearsal between master `85b6c7ef1` and integration `2630b4f46` reported **17 conflicting paths**. [#3480](https://github.com/WizardFactory/TodayWeather/pull/3480) is already on master. Copying version metadata alone would omit the behavior. The earlier clean merge check and hosted results cover older revisions.

After AK's review, refresh both tips and rehearse again. Keep strategy A. Start A1 from integration and merge the full master history there. Preserve both parents through reconciliation. Review the resulting diff against each parent including auto-merged files. Never resolve a whole side by default. Return A1 to integration through review, retaining master ancestry. If intermediate presentation would reintroduce duplicate messages, stack B and C on A1 and return the reviewed set together. No standalone release from a work branch.

On 2026-12-18 the same rehearsal between master `8f7cb5f69` and unchanged integration `2630b4f46` reported **58 conflicting paths**. The counts below supersede the earlier map. Read the [country checks and preserved behavior](../specs/issue-3464-master-delta.md) before resolving. A conflict-free file still needs semantic review.

| Area | Conflicting paths | Preserve together and test |
| --- | --- | --- |
| server1 | 11 | Reconcile narrative and gateway eligibility, requested locale and units, translated warnings, ranked expiry, caches and legacy fallback in both DB modes. Reconcile push engine, registry, runtime, transports, both stores and registration routes together. Check removed Node 10 coverage against replacement checks. |
| Web | 8 | Preserve direct and proxied request identity, charts, navigation, two tabs, PWA and desktop layout, expiry and language switching in unit and browser tests. |
| iOS | 17 | Preserve date identity alongside localized labels, air metric, national targets, widget, notification entry, storage, routes, sharing and layout assertions. Keep three- and four-tab navigation working. |
| Android | 18 | Reconcile session and state, forecast and air presentation, entry actions, widget and link resources, route fixtures, test registration and release CI. Exercise origin tab, deleted place and locale changes. |
| Documentation | 4 | Merge the mobile API contract and push diagram sources. Regenerate affected HTML through Archify from reconciled sources and verify both diagrams. |

The 2026-12-19 rehearsal with master `9b89ee3bf` and integration `2630b4f46` produced the same 58 paths. All five [#3513 search and keyboard files](../specs/issue-3464-master-delta.md#december-19-follow-up--search-and-the-side-menu) merged automatically. Keep [#3483](https://github.com/WizardFactory/TodayWeather/pull/3483) with #3513. The [overlay regression](https://github.com/WizardFactory/TodayWeather/blob/9b89ee3bfd8b09160db59ed0cc18c1a7dd904097/ios/TodayWeatherTests/PlacesScreenTests.swift#L184-L187) expects a result selected in Favorites to be saved. The same action from a forecast header opens a preview. Include both paths in A1 verification alongside the conflicting `AppLaunch.swift`. Check that menu targets follow the viewed place during a search, that the keyboard stays dismissed after returning and that cancel restores the original tab.

Before #3374 lands, record master, integration and the exact test merge SHAs. Verify the reconciled integration tip contains both reviewed histories with `git merge-base --is-ancestor` for each pinned parent. Repeat the checks for the final test merge with the then-current master. Re-run impacted checks after any tip moves. Ancestry alone cannot prove the behavior survived. Require the same semantic winners on that revision for all 22 profiles, both tabs, both Web modes and both native apps. Test supported sharing, older clients against the new server, new clients against legacy responses and disabled providers. Keep the release decision separate.

## Handoff checks for stage 4

- **B, facts and fallback.** Trace the domestic and world summary producers in server1, the web policy and both native domain models. Record which messages expose identity, times, area and actions independently of prose. Check older payloads, absent metadata and disagreeing sources. If additional metadata is necessary, obtain a reviewed additive contract and affected architecture and diagram updates before changing server1. Avoid provider calls in fixtures. A string parser is not an acceptable substitute.
- **B, selection.** Freeze the clock and input units. Exercise Busan plus a second active warning, expiry while open and after sleep, a late response after a city switch, stale Korean dates, unmarked fallback, identical readings in two formats and a third eligible topic after deduplication. Test normal, unsupported and failed responses. Verify that changing country of observation and UI language independently gives expected results.
- **C, presentation.** Use the same ordered facts in Hourly and Daily. Inspect non-Korean navigation without an Air tab, a warning with no usable detail URL, long names, large fonts, desktop keyboard access and screen readers. Check midnight and daylight transitions, yesterday's comparison, missing historical rain and continuous access to three-day detail. If chart changes are deferred, test existing behavior and keep the deferred findings visible.
- **D, evidence.** Run fast offline contract, client and snapshot checks on each PR. Use the [CI tiers](../docs/development/ci-tiers.md) for the heavier simulator, emulator and browser runs. Recapture each city with recorded locale, local time, data source, revision and viewport. Compare with the retained evidence and classify any unrelated failures separately. A prior hosted run on c4799b0dc does not attest to a new candidate.

No implementation handoff is ready while the owner gate is open. A rejected presentation should return to stage 3 with the affected city comparisons refreshed. Keep the integration tip available for other reviewed changes.
