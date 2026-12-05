# Delivery plan · native Apple Watch weather

[Issue](https://github.com/WizardFactory/TodayWeather/issues/3325) · [Screen definitions and data rules](../specs/issue-3325.md) · [Korean clickable review](../docs/design-system/apple-watch/review.html) · [Flow source](../docs/design-system/apple-watch/flow.json). Baseline 7afcd55ce. AK confirmed the no-phone-visit-limit rule on 2026-12-05.

## Implementation order

| Slice / dependency | Deliverable and ownership | Exit check |
|---|---|---|
| [A](https://github.com/WizardFactory/TodayWeather/issues/3336). Qualify the Watch contract | iOS owner. Check Xcode/watchOS SDK and paired-device support, choose deployment floor with AK using installed-base evidence. Build the minimum reusable subset of ios/Core on watchOS. Record payload keys, timestamps/time zones, units, missing sentinels, pollutant grades/standards and place identity with redacted Korean and overseas fixtures. | Smallest supported target builds and decodes an isolated fixture. A field-to-screen table identifies available source timestamps. Escalate if a server change is required. |
| [B](https://github.com/WizardFactory/TodayWeather/issues/3337). Deliver departure end to end / A | Native Watch app and WidgetKit extension under ios/, wiring in the native Xcode project. Render F1 → W1 from Watch location using existing mobile weather semantics. Own a device-local cache. Pair-device settings and catalog sync are optional and versioned. | Compare yesterday at matching local hour across midnight and unit changes. Missing phone visit, exactly 120 hours and six days allow identical refresh. Existing phone widget tests still pass. |
| [C](https://github.com/WizardFactory/TodayWeather/issues/3338). Deliver rain and air / B | Extend the same snapshot, coordinator, W2/W3 and F2/F3. Retain individual grades and times. Share an in-flight request when location, units and forecast match. | Distinguish 0%, missing probability, irregular intervals and unavailable pollutants. Tap routes and spoken timestamps match the selected metric and place. |
| [D](https://github.com/WizardFactory/TodayWeather/issues/3339). Qualify place changes and degraded operation / B, C | W4/W5 plus phone settings sender, watch receiver and extension consumer. Reconcile full versioned catalog, deletions, old phone versions and interrupted sync. Reject older results after navigation and retries. | Paired and phone-free runs cover GPS/Wi-Fi or cellular availability, airplane mode, denied permission, no cache, deleted place, expiry and retry. Late responses cannot replace the selected place. |
| [E](https://github.com/WizardFactory/TodayWeather/issues/3340). Release evidence / D | Native iOS owner with product and QA. Review accessibility, energy/network cost and phone regressions. Capture actual scenario screenshots and prepare editable manual and PDF when a runnable build exists. | PR checks are short and secret-free. Device, signing and slow checks run in release CI. AK reviews trial outcomes, default layout and freshness thresholds. |

One iOS integration owner sequences edits to shared projection and Xcode wiring. A–B form the first reviewable vertical slice. C follows on that base. D–E qualify the combined feature before release. An incompatible Watch package, unavailable domestic source times or ambiguous overseas grades triggers replanning of the affected metric. The old Cordova targets remain historical.

## User scenarios and acceptance

| Scenario / acceptance | Prerequisite → actions | Expected result and failure case |
|---|---|---|
| S1 Departure · AC1, AC3 | Parent with two comparable observations → raise wrist → decide on a layer → tap temperature | Compare against the same hour yesterday. Detail opens the same place. Missing yesterday gives current temperature only. Spoken copy includes direction. |
| S2 Rain · AC1, AC3 | Commuter planning a return journey → inspect slots → tap rain | Identify precipitation probability and interval. Gaps remain unknown, distinct from dry. Place-local times cross midnight correctly. |
| S3 Air · AC1, AC3 | Outdoor exerciser selects PM2.5 → read glance → tap → compare PM10 and observation time | Identify the selected pollutant and recency. Missing time, unknown grade and missing sibling have distinct representations. |
| S4 Away · AC2 | Runner leaves paired phone at home with last visit six days ago → change neighborhood → open Watch → select saved destination | Current and saved identities stay explicit. Repeat at exactly 120 hours and without a visit timestamp. Ignore late responses from the old area. |
| S5 Offline · AC2 | Walker has valid local data → disconnect → age cached weather through normal, dated and expired → reconnect and retry | Label last known area and time. Suppress expired observations. Recover the selected area. With no cache show retry. |
| S6 Permission · AC2 | First-time user → deny foreground location → select saved place if present → grant permission → choose current location | No silent fallback. Without saved places offer settings/retry and optional catalog sync. |
| S7 Haptics experiment · AC3 | Volunteer opts into a simulated rain alert → repeat event → disable alerts → repeat | Record lead time, repeated or disabled notifications and whether the decision changed. Native notifications remain a separate product experiment. |

## Korean user trials

Open the review HTML directly. Select temperature, rain or air in the central-slot selector, then tap the weather complication. Try “폰 없이 이동 · 6일 미접속”, “오프라인 · 관측 만료” and “처음 사용 · 위치 권한 거부”. Use “다시 시도” to simulate recovery. The Modular-style example puts one TodayWeather choice beside the clock, date, battery, activity, alarm and timer. The wearer controls slot assignments. System slot size, permissions, VoiceOver and scheduling require an actual Watch target.

Proposed formative round: six Korean Watch users across caregivers/commuters, outdoor exercisers and people who leave the phone behind, including a VoiceOver user where possible. Counterbalance temperature-first and rain-first tasks using identical fixtures. Ask what they would wear, whether they need an umbrella, and when they would exercise. Record first interpretation, taps, time and the location/time they inferred. Measure comprehension independently of personal clothing preferences.

Proposed advance rule per glance: at least five of six correctly interpret the comparison, probability interval or pollutant/time before tapping. Any reading of expired data as current or home as the runner's location triggers a label/recovery revision and repeat trial. If preferences split by activity, preserve selectable slots. For alerts, record actual event, delivery time, duplication and changed plans before selecting a lead-time target. These are trial proposals; no participants have been tested.

## Verification and rollout handoff

- Run isolated package tests with **swift test --package-path ios/Core**. Reuse the [iOS PR checks](../.github/workflows/ios.yml). Add a simulator build-for-testing on the actual new Watch scheme after A. Do not assume that scheme already exists.
- Inject clocks, network failures and fixtures for KMA sentinels, overseas missing air, midnight/DST, freshness boundaries, stale catalog versions and identity changes. Recheck the existing iPhone widget expiry.
- In release verification exercise compact/rectangular slots, VoiceOver, larger type, monochrome tint and always-on when available. Test a paired watch with its phone out of reach, including GPS-only and cellular configurations. Measure fetches per active Watch, cache hits and age at display without recording raw locations.
- Make new Watch state versioned and optional for older clients. Stage the native release. Hold unqualified slices and preserve the iPhone schema. No backend migration is proposed.
