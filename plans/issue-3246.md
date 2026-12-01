# Plan: native ad redesign with a fixed banner, floating tabs and App Open (#3246)

Consumes [issue #3246](https://github.com/WizardFactory/TodayWeather/issues/3246), its [bottom-layout comment](https://github.com/WizardFactory/TodayWeather/issues/3246#issuecomment-7233242157), the shared [spec](../specs/issue-3246.md) and the [layout study](../specs/ios-ad-redesign.html) (superseded for iOS by AK's 2026-12-01 layout, spec BA-1). Planned against `master` at `0e377cd8d`; rechecked at `211c576df`. In between, Android defers the Ads SDK start until after the first content draw and an idle point (#3234: `16d9c824c`, `6ef4b1554`, `dfe817d5d`), which makes cold-launch App Open on Android rare (spec: opportunity window), and both apps tag team installations `internal` (#3228), touching `AdsSettings`/`Monetization` on iOS and `TodayWeatherApp`/`analytics/TrafficType.kt` on Android. The Android `AdsConsent.kt` changes in that range are #3234's. Neither changes the task split. Scope: native iOS and native Android. WebApp, Cordova and the servers are out of scope. The frozen 2.1.0 candidate (`353da6a5b`) is unaffected; every PR here targets a later candidate.

## Repository facts that shape the split

- Both platforms already carry three Remote Config format switches next to the all-ads gate `tw_banner_enabled`: `tw_native_enabled`, `tw_interstitial_enabled` (default `true`), `tw_app_banner_enabled` (default `false`, only `"true"` enables) and `tw_interstitial_chance` (#3211, #3213). [iOS](../ios/Core/Sources/TWDomain/Ads/RemoteBannerConfig.swift) · [Android](../android/app/src/main/java/net/wizardfactory/todayweather/analytics/RemoteBannerConfig.kt) · [Switch operations](../docs/operations/monetization.md)
- The anchored adaptive banner already exists under the tab bar on both platforms (`TwAds`, `AdMobBanner`, iOS `ShellFrame`, Android `BannerSlot`). The redesign moves and reframes it; it does not add an SDK format.
- Release validation requires native and interstitial units: iOS `AdsSettings.from` and `ios/tools/ads/check_release.py`; Android `releaseAdsMissing` in `android/app/build.gradle.kts`. Private inputs live in `ios/Private.xcconfig` and `android/private.properties` and are snapshotted by `scripts/private-inputs.py` ([procedure](../docs/operations/private-inputs.md)).
- Ad delivery has Archify diagrams: `docs/architecture/diagrams/{android-ad-delivery,ios-forecast-ad-delivery}.json`. Manuals: `docs/user/{ios-app,android-app}/forecast-ads/` and the main tab manuals.
- Android baseline-profile journeys dismiss an interstitial that covers the tabs (`android/baselineprofile/.../Journeys.kt`); removing the format changes the journeys and their generated profiles.
- Emulator and simulator suites belong to release CI; PR CI stays hermetic ([CI tiers](../docs/development/ci-tiers.md)).

## Decisions

Settled by the issue: format set, layout order, App Open rules, the parameters `tw_app_open_chance` (0–100, default 30) and `tw_app_open_daily_cap` (≥ 0, default 1), an independent App Open switch initially off, legacy key semantics for older builds.

Planning choices (recommended defaults; AK may override before the affected task starts):

| ID | Choice | Default taken by the plan | Affects |
| --- | --- | --- | --- |
| D1 | Banner switch of the redesigned builds | Reuse `tw_app_banner_enabled` with its current meaning and in-app default `false`. Serve it to redesigned builds with a Firebase condition on their version/build, as monetization.md prescribes for #3211. No new banner key. | P2, P3, O3 |
| D2 | App Open switch | New key `tw_app_open_enabled`, in-app default `false`, only `"true"` enables. `tw_banner_enabled=false` still stops every format. | P1, O3 |
| D3 | Merge order | Expand, then remove: App Open (switch off) and the new bottom layout land while the native and interstitial code still exists, so `master` stays releasable after every PR. Retirement is the last PR per platform. P3 of a platform merges only after O1 and O2 are done for that platform, O3 has published the App Open defaults, and the platform's next version/build identifier is fixed and the conditional `tw_app_banner_enabled=true` targeting it is published. Then any candidate cut after P3 serves the banner, and App Open once switched on. | P1–P3 |
| D5 | Banner position | iOS: the banner floats directly above a translucent, floating rounded menu, separated by a small non-interactive gap, and the page scrolls under both (AK, 2026-12-01, reference: AdMob iOS app; supersedes the iOS part of AK, 2026-11-29). Android (#3259, PR #3266) currently keeps the banner below an opaque rounded menu at the bottom of the app (AK, 2026-11-29), pending AK's decision. Google's guidance discourages banners adjacent to navigation; AK chose the reference layout with the non-interactive gap for iOS. | P2, spec BA-1 |
| D6 | Revenue after the switch | No rollback because revenue drops (AK, 2026-11-29). Retirement stays in the same release as planned. | P3, risks |
| D7 | First App Open | No warm-up: the first eligible entry after first-use setup draws. Only the setup itself is excluded (spec E-7). | P1 |
| D8 | Daily allowance | Generalize the existing interstitial cap store rules (iOS `ForecastAdVisits`, Android `ForecastVisits`) from one display to N charges; App Open uses its own record beside the interstitial's, so the formats never share an allowance (spec AL-13). Android (#3258) implements the generalized rules in a separate type with its own record (`core-domain` `DailyAllowance`) and leaves `ForecastVisits` unchanged until A3 removes it. iOS (#3260) does the same: a separate `TWDomain` `DailyAllowance` with its own record (`app-open-day.json` beside `forecast-ad-day.json`); `ForecastAdVisits` stays unchanged until I3 removes it whole. | P1, P3 |
| D4 | App Open unit in release validation | Optional at runtime (absent or malformed: App Open off, like the banner unit in #3211), required by the release checks once O1 has created the unit. | P1, P3, O2 |

## User scenarios

| ID | User | Goal | Prerequisites | Steps | Expected | Failure path | Criteria |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | Reader | Read a whole forecast | Banner eligible | Open Hourly, Daily, Air and Saved Places; scroll each to the end | Last row, chart labels and bottom actions fully visible above the menu (Android: banner strip below it) or, on iOS, above the floating banner and menu (BA-1); tapping the last action runs its own handler; tabs never move during a touch or scroll | No-fill or late fill: strip reserved before load, reclaimed at a stable transition, no banner-height gap remains | C1 |
| S2 | Reader | Switch tabs | Redesigned build | Tap Hourly ↔ Daily repeatedly | Immediate navigation; SDK log shows no native or interstitial request | — | C1 |
| S3 | Reader | Open the app | Consent, switch on, ad ready and unexpired, chance 100, allowance left | Cold launch, or return from background | App Open shows before any weather interaction; SDK close returns to the same tab, place and scroll position once; banner hidden until the next deliberate interaction | Ad not ready when weather is ready, expired or failing: weather opens directly, no late cover, no second draw | C2, C4 |
| S4 | Reader | Grant a permission or rotate | App running | Dismiss a permission dialog, Control Center, rotate (Android recreation), open a second iPad scene, dismiss an ad | No new draw | — | C2 |
| S5 | Reader | Follow a shortcut | Widget, notification or deep link; first-use setup | Enter through that route | Destination opens directly, no App Open | — | C2 |
| S6 | Operator | Tune App Open without a release | One impression today, chance 100 | Activate cap 3; later cap 1; then 0, malformed and offline values per parameter | Two more impressions, then suppression (also after restart); zero suppresses; malformed uses the default; offline uses the last activated or default | Fetch fails: stored values stay | C3 |
| S7 | Operator | Stop ads | — | Publish `tw_app_open_enabled=false` or `tw_banner_enabled=false`; revoke consent | No new requests; pending loads and stale callbacks show nothing | — | C5 |
| S8 | Reader on an older build | Keep today's ads | 2.0.x or 2.1.0 with the new template | Open the app | Original native, interstitial and banner behaviour from the unchanged keys | — | C5 |
| S9 | Reader with assistive settings | Use the bottom area | Largest text, compact landscape, VoiceOver/TalkBack, keyboard in Saved Places, Android gesture and three-button modes, iPhone home indicator | Navigate all tabs | Labelled tabs with selected-state semantics and ≥ 44 pt / 48 dp targets; inset applied once; banner omitted when space is short, hidden with the keyboard | — | C1, C4 |
| S10 | Reader | Midnight and restart | Cap reached today | Restart; cross local midnight | Allowance persists across restart and resets at local midnight | Clock change: count keyed by local calendar day | C2 |

C1–C5 are the five completion criteria of #3246 in their order.

## Tasks and PR map

Every PR targets `master`. Merge a PR's moved base into its branch before pushing, so CI placement checks see only the PR's own files. The coordinator owns `RemoteBannerConfig`, `Monetization`/`MainActivity` and shell files across PRs on the same platform and serializes their merges.

| PR | Tasks | Purpose | Depends on | Owned scope |
| --- | --- | --- | --- | --- |
| PR-0 | T0 (#3257) | Shared contract | — | `specs/issue-3246.md`, this plan, the layout study |
| PR-A1 | A1 (#3258) | Android App Open behind its switch | PR-0 | `android/core-domain/.../ads/` (new policy), `android/app/.../ads/` (new coordinator), `analytics/RemoteBannerConfig.kt`, `MainActivity.kt` entry wiring, `app/build.gradle.kts` unit, tests |
| PR-A2 | A2 (#3259) | Android bottom layout | PR-0 | `ui/shell/Shell.kt` (menu, strip, inset ownership), `ads/TwAds.kt`, `ads/AdMobBanner.kt`, `MainActivity.kt` banner slot, tests |
| PR-A3 | A3 (#3262) | Android retirement | PR-A1, PR-A2 | Remove `NativeForecastAds`, `NativeInventory`, `ForecastInterstitial`, `ForecastVisits` (App Open uses `DailyAllowance`) and tests; release validation; baseline profiles; docs |
| PR-I1 | I1 (#3260) | iOS App Open behind its switch | PR-0 | `ios/Core/Sources/TWDomain/Ads/` (new policy), `ios/TodayWeather/Ads/` (coordinator, `Monetization`, `FirebaseBridges`, `AdsSettings`), `Shell/ShellView.swift` + `AppScenes.swift` entry routing, `Support/*`, tests |
| PR-I2 | I2 (#3261) | iOS bottom layout | PR-0 | `Shell/ShellView.swift` (`ShellFrame`, `TabBar`), `Ads/AdMobBanner.swift`, `TwAds.swift`, tests |
| PR-I3 | I3 (#3263) | iOS retirement | PR-I1, PR-I2 | Remove `ForecastNativeAds`, `ForecastCreativeHost`, `ForecastInterstitial`, `ForecastAdVisits` whole (with `forecast-ad-day.json`; App Open uses its own `DailyAllowance`), `NativeAdVisit`, page slots and tests; release validation; docs |

P1 and P2 of a platform are independent in behaviour but share `MainActivity`/`ShellView`; they may be built in parallel and merge in either order, the second rebasing on the first. Ops tasks O1–O4 are human-owned and outside PRs; their checklist is in the #3246 body. Issue tracker: [#3246 sub-issues](https://github.com/WizardFactory/TodayWeather/issues/3246) own task status; this plan owns the decomposition.

### T0 · Shared contract (docs PR)

- **Outcome.** One canonical spec for both platforms: bottom area, App Open entry rules, the Remote Config table (D1, D2), allowance semantics and a numbered case table that both platforms' unit tests implement verbatim (parsing of each key; cap transitions 1→3, 3→1, 0; day boundary; durable charge at reservation, refund on a presentation error before an impression, charge of a later impression date; entry classification).
- **Checks.** Link check; the case table covers every Remote Config bullet and every C2/C3 item of the issue. No runtime check.
- **Allowed.** Docs commit and PR; no code.

### A1 / I1 · App Open behind `tw_app_open_enabled` (one per platform)

**State ownership (design return after PR #3265 review rounds 1–3).** Three rounds found defects of one kind: App Open state was split between the process (allowance, entry tracking) and per-activity/scene objects (Remote Config snapshot, consent, coordinator, cold flag), and decisions used values cached from earlier emissions. Both platforms use this ownership:

- **One process-level App Open owner** (Android: owned by the `Application`; iOS: owned by the app, not a scene) holds the coordinator, the loaded ad, the allowance, entry tracking and the cold-launch window. Activities or scenes only register as the current presenter while resumed/foreground-active and unregister when they stop.
- **Decisions pull current values.** At each decision point — starting a load, accepting a load callback, reserving a presentation — the owner reads the current gates: consent permits requests (queried from the consent SDK) and no privacy form is open (process-level state in the owner: the consent flow reports each form opening and closing, so the gate holds with no presenter registered; Android `AdsConsent` → `AppOpenService`), the latest valid all-ads pair, the App Open settings from the latest activation, the cold-window state. No decision uses a value captured from an earlier emission.
- **One process-level Remote Config reader for App Open keys and the all-ads pair**, applied from every activation (including activations after the 12-second banner deadline). The existing per-screen banner/interstitial configuration keeps its pre-#3258 timing exactly, including which late fetches may change `tw_interstitial_chance`.
- **The cold-launch window is process-level** and closes when the first weather load for the selected place settles, ready or failed (spec AO-6–AO-6c). A recreated activity in a live process is never cold.
- **iOS entry route (#3260, PR #3267 review).** UIKit can deliver an entry's route after the scene becomes active (the notification response is queued separately). The iOS owner therefore evaluates an opportunity only after a route-settle period (500 ms, `AppOpenService.routeSettleMs`); a route or a deliberate interaction within it ends the opportunity, and a return is decided by the inventory at the activation (spec "Opportunity window"). A route after the period is treated as an ordinary entry (accepted limit, spec E-8; measured in O4). The owner takes the entry's facts once at the activation (the ad loaded then, a full-screen ad presented then) and compares against them at the decision. Replan if O4 shows routes later than 500 ms.

**Hand-off returns are app-level (design return after PR #3267 review rounds 1–3).** Tracking which scene started an external open failed under async opens, other scenes activating, late failure callbacks and process death. E-9 is an app-level rule: each app-started hand-off (system URL open, mail, store, share sheet, privacy form, ad click-through) is an operation record owned by the app-level owner, not by a scene. When the app goes to the background, the owner snapshots the operations that are pending or reported launched; the next return of the app (any scene) is a hand-off return if that snapshot still holds an operation that has not reported failure, including after process death (the snapshot is persisted). A failure callback marks only its own operation, whenever it arrives, also after the background transition. Scene activations never clear operations; the snapshot is consumed by the return. Erring this way skips at most one opportunity. Between a background transition and the next return the snapshot stays open: any operation or click-through reported in that interval (a click callback can arrive after the background notification) is added to the snapshot and persisted, and the return consumes everything collected; nothing reported in the interval goes to the live list.

- **Outcome.** With the switch on, S3–S7 and S10 hold; with it off (default) the build behaves exactly as before. Existing formats untouched.
- **Domain (pure, test-first).** `AppOpenPolicy`: parse chance/cap/switch per the spec's RC cases; draw with an injected random source; evaluate opportunities in the spec's order. The allowance generalizes the existing cap store (D8: iOS `ForecastAdVisits`, Android `ForecastVisits`) from one display to the cap: durable charge at reservation, refund on a presentation error before an impression, charge of a later impression date, earlier dates skipped (spec AL cases). App Open keeps its own record beside the interstitial's (spec AL-13); the interstitial's existing record and behaviour stay unchanged until retirement. On Android, `ForecastTransition` treats presentation start and impression as one display; App Open must take the later-date charge from the impression callback (AL-4d). Read the activated values at each eligible entry, so a fetched change applies to the next opportunity without a new binary.
- **Coordinator.** Preload when consent and the request policy allow and the switch is on; discard after 4 h; invalidate pending loads and callbacks when eligibility drops; present only on the entering scene/activity before weather interaction; resume the intended destination exactly once; never delay ready weather.
- **Entry classification.** iOS: one opportunity per app background→foreground transition across scenes (`scenePhase` in `RootView`, `AppScenes`), ignoring inactive/active cycles, extra scenes and ad dismissal. Android: process-level foreground (`ProcessLifecycleOwner` or equivalent) with activity recreation and permission dialogs ignored. Both: skip first-use setup, widget, notification and deep-link entries (existing intent/URL routing).
- **Banner interplay.** Hide the existing banner while App Open is presented and until the next deliberate weather interaction.
- **Config and units.** Debug uses Google's App Open demo unit; Release reads the new private unit (D4).
- **Analytics.** Extend the platform's `AnalyticsSchema` (iOS `ios/Core/Sources/TWDomain/Ads/AnalyticsSchema.swift`, Android `android/core-domain/.../analytics/AnalyticsSchema.kt`): `app_open` in `ad_format` of `ad_lifecycle` and `ad_load_error`, `show_failed` in `ad_lifecycle` `action`. Schema tests show the `app_open` lifecycle events and `show_failed` pass validation.
- **Older-build compatibility.** While the legacy parser still exists, a test feeds the template with the new App Open keys and a redesigned-version conditional value and shows `tw_native_enabled`, `tw_interstitial_enabled`, `tw_interstitial_chance` and `tw_app_banner_enabled` resolve as before.
- **Checks.** PR CI: unit tests of the T0 cases (0%, 100%, boundary; cap transitions; midnight; restart via a fresh store), coordinator tests with fakes for late, expired, failed and revoked inventory; build. Release CI: Android instrumented test with Google test units and fixed Remote Config (`AdsDeviceTest` pattern); iOS hosted test with an injected `BannerConfigSource`. Archify: add the App Open entry flow to the platform's ad-delivery diagram and run its artifact, browser and visual checks. Docs: `android/README.md` / `ios/README.md` ads section, `docs/operations/monetization.md` switch table.
- **Replan if** the SDK cannot present over the shell without delaying ready weather, or entry routing cannot distinguish widget/notification entries at foreground time.

### A2 / I2 · Bottom layout (one per platform)

**Banner decision (design return after PR #3266 review rounds 1–3).** Three rounds found request/display defects of one kind: decisions were split between a load state machine and the banner owner, each path reading part of the inputs (strip width, slot, covered, failed widths, delay, consent). Both platforms use this shape:

- **One pure decision function** evaluated on every input change: inputs are the reserved strip width, whether the window currently has a slot of exactly that width, whether the banner is wanted (consent, switches, delay elapsed, nothing hiding or covering it), the set of widths that got a no-fill in this activity/scene, the load state (none, loading width W, loaded width W) and the request-spacing deadline. Output is one action: request width W, wait until T, show the loaded banner, or hide.
- **A request requires everything at once:** wanted and not covered, a slot of the reserved width, that width not in the no-fill set, and the spacing deadline passed. A load result is shown only if the same conditions (except spacing) still hold for its width.
- **The executor only executes.** It hides the previous banner before issuing a request, so a synchronous load callback cannot be overwritten; callbacks feed the function as new inputs.
- **Tests enumerate the input combinations** of the function (table-driven), plus a few executor tests for callback ordering.

- **Outcome.** S1 and S9 hold: content viewport, rounded inset four-tab menu with a filled selected indicator, non-interactive gap, reserved adaptive banner strip at the bottom, system inset once (BA-1; on iOS since AK's 2026-12-01 decision the content runs under a translucent floating menu with the banner directly above it). Tab order, labels, routes, IDs and startup destination unchanged. Banner hidden for keyboard, editing, menus, dialogs, consent and full-screen ads; omitted when vertical space is short. Native cards and the interstitial keep working under their switches.
- **Checks.** PR CI: unit/JVM tests of the bottom-area height model (menu at font scale, banner at width, gap, inset, keyboard, short-height omission) and banner reservation/reclaim; build. Release CI: Android `window-fit` and parity runners (`android/tools/release-ci/run-suites.sh`) across sizes, font scales and navigation modes; iOS simulator layout tests on a small iPhone and landscape with large text. Screenshots: shell/main-tab manuals via `screenshot-manual`, rendered PDF visually checked.
- **Android specifics.** ≥ 48 × 48 dp targets, TalkBack selected-tab semantics retained, label wrapping at large fonts, gesture and three-button modes.

### A3 / I3 · Retirement (one per platform)

- **Outcome.** S2 and S8 hold. The redesigned build requests no native or interstitial ad and no longer reads `tw_native_enabled`, `tw_interstitial_enabled` or `tw_interstitial_chance`; the constants stay documented for older builds. Release validation requires app ID, banner and App Open units and no longer the retired units.
- **Parity docs.** Android `android/parity.md` O19 and iOS `ios/parity.md` O19 describe the retired cards and interstitials; update both rows and their test references.
- **Removal.** Delete the formats' classes, page slots, inventory and visit tracking, their tests and device tests (`ForecastInterstitialDeviceTest`, `NativeAdScreenTests`, `ForecastInterstitialTests`, …) and their capture paths (`run-ads-check.sh`, `run-manual-capture.sh`, `check_release.py`, `build.gradle.kts`). Android: update `Journeys.kt` and regenerate baseline profiles in the same PR. Analytics stops emitting `native`/`interstitial`.
- **Checks.** PR CI: full unit suites, build, a test that the release-config check accepts banner + App Open without native/interstitial and rejects a missing App Open unit. Older builds are not changed by this PR; their key resolution was tested in P1 and is checked on the installed 2.1.0 build against the published template in O4. Release CI: device suites without the retired classes. Docs: README ads sections, `docs/rewrite/android-forecast-ad-placement.md` marked superseded, monetization.md (which builds read which keys), Archify diagrams with the retired flows removed, forecast-ads manuals rebuilt with banner and App Open screenshots.

### Human-owned operations

| ID | Action | Owner | Needed before |
| --- | --- | --- | --- |
| O1 | Create an App Open ad unit per platform in AdMob; record unit IDs outside Git | AK | Release candidate containing P1 with real ads |
| O2 | Add `TW_ADMOB_APP_OPEN_IOS` / `TW_ADMOB_APP_OPEN_ANDROID` to the private inputs in `~/.config/todayweather/{ios,android}/` and take a `scripts/private-inputs.py snapshot` | Agent with AK's authorization | Same |
| O3 | Remote Config: publish defaults `tw_app_open_enabled=false`, `tw_app_open_chance=30`, `tw_app_open_daily_cap=1`; conditional `tw_app_banner_enabled=true` for the redesigned version/build only (D1; Android 2.2.0, versionCode 202000 and later — AK 2026-11-30); turn App Open on after O4 | AK | Merge of the platform's P3 (D3) |
| O4 | Release-candidate acceptance: physical iPhone and Android emulator with SDK test ads (S1, S3, S9, rotation, gesture/three-button, recreation); S6 with real Remote Config activation through a condition limited to the test installation; S8 on the installed 2.1.0 build of each platform against the published template; on iOS, the delay between the scene's activation and a notification tap's, a widget's and a link's route (spec E-8 settle period, 500 ms); S21+ only with AK's approval for that run; release CI for both targets | Agent, AK for device approval and store steps | Store submission |

## Critical path and parallelism

`T0 → {A1 ∥ A2} → A3` and `T0 → {I1 ∥ I2} → I3`; the Android and iOS tracks are independent. Ready frontier after this plan: T0. Integration checkpoints: after each P1 and P2 merge, the platform's full PR CI on `master`; before P3 merges, the platform's release CI on the P3 head. Completion of #3246 needs A3, I3 and O4 on both platforms; #3246 stays open until then (use "Refs #3246" in partial PRs).

## Risks and replan triggers

- A release with P3 but no banner condition or App Open defaults would serve no ad by default: guarded by D3 and O3.
- Revenue may fall after the switch; AK accepts this and no rollback is planned for it (D6). Format-level analytics still report the change.
- Google policy on banner spacing gives no fixed value: confirm the gap on device in O4; adjust the constant in a follow-up commit, not a redesign.
- iPad multi-scene and Android split-screen widths can make the banner unavailable often; acceptable by the issue (omit when short), but record the share in analytics after release.
- Two fix-on-fix review rounds on any PR return that PR to design.
