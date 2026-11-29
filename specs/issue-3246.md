# Native ad redesign: fixed banner, floating tabs and App Open (#3246)

Shared behaviour contract for native iOS and native Android. Requirements: [#3246](https://github.com/WizardFactory/TodayWeather/issues/3246) and its [bottom-layout comment](https://github.com/WizardFactory/TodayWeather/issues/3246#issuecomment-7233242157). Delivery: [plan](../plans/issue-3246.md). Visual intent: [layout study](ios-ad-redesign.html), which uses sample weather and simulated ads; Google supplies the real creative, branding and dismissal control. Written against `master` at `211c576df`.

Both platforms implement every numbered case below in their own unit tests and name the case ID in the test. A case that a platform cannot observe in a unit test (for example an SDK callback order) is covered by that platform's hosted or instrumented test instead, named the same way.

## Formats

| Existing surface (both apps) | Redesigned build |
| --- | --- |
| Native cards in Saved Places, Hourly, Daily and Air | Continuous content. Slot markers, native requests, inventory and visit tracking are retired. |
| Interstitial on qualifying Hourly/Daily tab switches | Direct tab selection. Full-screen inventory belongs to app entry. |
| Optional adaptive banner under a full-width tab bar | One width-aware adaptive banner in a reserved strip above a rounded, inset tab menu. |
| — | App Open ad on a genuine app entry, by probability and daily cap. |

## Remote Config

| Key | Valid values | In-app default | Redesigned builds | Older builds |
| --- | --- | --- | --- | --- |
| `tw_banner_enabled` | `true`/`false` with `tw_banner_delay_seconds` (existing pair rule) | `true` | All-ads gate, unchanged | Unchanged |
| `tw_banner_delay_seconds` | integer 0–120, valid only as a pair with `tw_banner_enabled` | `0` | Delay before the banner, counted from app open. App Open ignores it | Android: every format; iOS: banner only |
| `tw_app_banner_enabled` | only `"true"` enables | `false` | Anchored banner. Served to redesigned versions by a Firebase condition on their version/build ([procedure](../docs/operations/monetization.md)) | Same meaning (2.1.0 and later) |
| `tw_app_open_enabled` | only `"true"` enables | `false` | App Open switch | Not read |
| `tw_app_open_chance` | ASCII digits, 0–100 | `30` | Draw per eligible opportunity, percent | Not read |
| `tw_app_open_daily_cap` | ASCII digits, any length, read as a 64-bit integer; values above 9223372036854775807 saturate to it (no reachable count differs) | `1` | Impressions per installation per local calendar day | Not read |
| `tw_native_enabled`, `tw_interstitial_enabled`, `tw_interstitial_chance` | existing | existing | Read until the retirement task (#3262, #3263), then ignored | Unchanged |

The client reads the activated App Open values at every opportunity, so a fetched and activated change applies to the next opportunity without a new build. Offline clients use the last activated values, otherwise the defaults. `tw_banner_enabled=false` stops every format, App Open included.

### Parsing cases

| ID | Input | Result |
| --- | --- | --- |
| RC-1 | `tw_app_open_enabled` = `"true"` | on |
| RC-2 | `tw_app_open_enabled` = `"false"`, absent, `""`, `"TRUE"`, `"1"` | off |
| RC-3 | `tw_app_open_chance` = `"0"`, `"30"`, `"100"` | 0, 30, 100 |
| RC-4 | `tw_app_open_chance` = absent, `""`, `"101"`, `"-1"`, `"3.5"`, `" 30"`, `"30%"` | 30 |
| RC-5 | `tw_app_open_daily_cap` = `"0"`, `"1"`, `"3"` | 0, 1, 3 |
| RC-6 | `tw_app_open_daily_cap` = absent, `""`, `"-1"`, `"x"`, `"1.5"`, `" 1"` | 1 |
| RC-6a | `tw_app_open_daily_cap` = `"2147483648"`, `"99999999999"`, `"99999999999999999999"`, `"0002"` | 2147483648, 99999999999, 9223372036854775807, 2 (both platforms, never the default) |
| RC-7 | A malformed chance with a valid cap (and the reverse) | Each key falls back independently |
| RC-8 | `tw_banner_enabled=false` with `tw_app_open_enabled=true` | No App Open request or presentation |
| RC-9 | Fetch fails after an earlier activation | The earlier activated values apply |
| RC-10 | No activation ever (fresh offline install) | Defaults: off, 30, 1 |
| RC-11 | Cap 2, one impression today, injected `r = 30`. Chance 30: not shown. Then chance 100 is activated in the running process | Count stays 1 after the activation; the next opportunity with `r = 30` is shown and the count becomes 2 |
| RC-12 | `tw_banner_delay_seconds=60` in a valid pair | App Open timing unchanged; the banner waits 60 s |
| RC-13 | Invalid `tw_banner_enabled`/`tw_banner_delay_seconds` pair after a valid one | The all-ads gate keeps the last valid value (existing pair rule) |
| RC-14 | `tw_app_open_enabled` absent or off | Zero App Open SDK requests; banner behaviour unchanged |
| RC-15 | An ad is loaded, then consent is revoked or `tw_app_open_enabled`/`tw_banner_enabled` is turned off | The loaded ad is discarded; re-enabling starts a new load and the discarded ad is never shown |

## App Open

### Opportunities

An opportunity is one app entry. The client evaluates it once, then shows the ad or opens weather directly.

| ID | Event | Opportunity |
| --- | --- | --- |
| E-1 | Ordinary cold launch from the launcher or home screen | Yes |
| E-2 | Return after the app was fully in the background (iOS: every scene backgrounded; Android: process-level stop) | Yes |
| E-3 | Inactive→active without background: Control Center, notification shade, system alert, permission prompt | No |
| E-4 | Android activity recreation: rotation, configuration or theme change | No |
| E-5 | iOS: another scene activates while one is already in the foreground | No |
| E-6 | Return from the App Open ad or any other full-screen ad | No |
| E-7 | First-use setup not completed (start page, onboarding) | No |
| E-8 | Entry from a widget, notification or deep link, cold or warm | No |
| E-9 | Return from a hand-off the app started: system settings, store page, mail, browser, share sheet, privacy form | No |
| E-10 | Return from an ad click-through (banner or App Open) | No |
| E-11 | Two foreground signals for one transition (duplicate callbacks, two scenes) | One opportunity |

### Opportunity window

- **Background return (E-2).** Evaluated once, at the foreground transition, with the state at that moment.
- **Cold launch (E-1).** The window opens at process start and closes when weather becomes ready: the app holds weather content (cached or fetched) it can show for the selected place, before that content is drawn. It is evaluated once, at the first of: an ad finishes loading inside the window, or the window closes. A load completing after the window closed only serves a later opportunity. On Android the Ads SDK starts after the first content draw (#3234), so cold-launch impressions are expected to be rare there; the rule is the same.

### Evaluation order

At the evaluation the client checks, in this order, and stops at the first failure without drawing:

1. Consent permits requests, `tw_banner_enabled` and `tw_app_open_enabled` are on, and no privacy form is open.
2. A loaded ad exists and was loaded less than 4 hours ago.
3. The allowance permits: today's count (Allowance) is below the cap, and today is not earlier than the stored date.
4. Draw: an integer `r` uniform in 0–99 from an injected source; show when `r < chance`.

| ID | Case | Result |
| --- | --- | --- |
| AO-1 | Chance 0, all else eligible | Never shown |
| AO-2 | Chance 100 | Shown |
| AO-3 | Chance 30, `r = 29` / `r = 30` | Shown / not shown |
| AO-4 | Background return with no loaded ad | Weather stays; no draw; a later load serves a later opportunity only |
| AO-4a | Cold launch: the ad loads before the first weather content | Evaluated at the load; if shown, it covers the loading surface (PR-1) |
| AO-5 | Ad loaded 4 hours ago or more | Discarded and reloaded when eligible; this opportunity is skipped |
| AO-6 | Cold launch: weather becomes ready before an ad loads | Evaluated as "no loaded ad"; the opportunity ends; a load or presentation callback arriving later shows nothing |
| AO-6a | Cold launch: cached weather becomes ready, then an ad loads, then the first weather frame is drawn | No present call |
| AO-7 | Consent revoked, a switch turned off or the privacy form opened while a load is pending | The load result is discarded; no presentation from a stale callback |
| AO-8 | One opportunity | At most one draw and one presentation |

### Allowance

The allowance is a persisted pair (latest impression date, count on that date). Dates are the device's local calendar dates. Each opportunity takes its date `d` once, when it is evaluated, and an impression from it counts on that `d`, whatever the clock says when the impression callback arrives. At an opportunity on date `d`: if `d` equals the stored date, the stored count applies; if `d` is later, the count is 0; if `d` is earlier (clock or time zone moved back), the opportunity is skipped, so no earlier date regains an allowance. A reservation is an in-memory flag, set immediately before the SDK's present call and cleared on the SDK's dismissal or presentation-error callback.

| ID | Case | Result |
| --- | --- | --- |
| AL-1 | Impression callback | The count on the opportunity's date +1 (pair becomes that date and count), persisted before the next opportunity |
| AL-2 | Restart after one impression, cap 1 | Next opportunity skipped |
| AL-3 | Local midnight passes (today later than the stored date) | Count 0 |
| AL-4 | No stored pair (fresh install) | Count 0 |
| AL-4a | Cap 1: an impression on date A, then on date B, then a time-zone or clock change back to date A | Skipped (A is earlier than B) |
| AL-4b | As AL-4a, then the clock returns to date B | Skipped (count on B is 1) |
| AL-4c | Cap 2, stored (B, 1); an opportunity on B is reserved, then the time zone moves to date A before the impression callback | The impression counts on B: stored (B, 2); a later opportunity on B or A is skipped |
| AL-5 | One impression, then cap 1→3, chance 100 | Two more impressions today, then skipped |
| AL-6 | Three impressions with cap 3, then cap 3→1 | Next opportunity skipped, also after restart |
| AL-6a | One impression with cap 3, then cap 3→1 | Next opportunity skipped (count equals the cap) |
| AL-7 | Cap 0 | Never shown; count unchanged |
| AL-8 | Present call | Reservation set first; the SDK's present is called once per opportunity; no count change yet |
| AL-8a | A second opportunity signal while the reservation is set | Ignored: no draw, no present call |
| AL-9 | Presentation error | Reservation released, count unchanged, weather opens directly, no second draw for this entry |
| AL-10 | Impression without a dismissal callback (process killed) | Count stays incremented |
| AL-11 | Two impression callbacks for one presentation | Counted once |
| AL-12 | Dismissal after an impression | Reservation cleared; count already incremented; the next opportunity is evaluated normally |
| AL-13 | Dismissal without an impression callback | Reservation cleared; count unchanged; the next opportunity is evaluated normally |

### Presentation and return

| ID | Case | Result |
| --- | --- | --- |
| PR-1 | Shown on cold launch | Over the loading surface, before the user can interact with weather |
| PR-2 | Shown on background return | Immediately at the transition, from the entering scene/activity, before interaction |
| PR-3 | SDK close | The same tab, place and scroll position, resumed exactly once |
| PR-4 | Banner while App Open is presented | Hidden, and stays hidden until the next deliberate weather interaction (tap, scroll or tab switch) |
| PR-5 | After dismissal | Preload the next ad when eligible, for a later opportunity |

## Bottom area

The shell owns everything below the page viewport. Pages keep their normal reading margins and add no banner spacer.

| ID | Rule |
| --- | --- |
| BA-1 | Top to bottom: page viewport, banner strip (when eligible), rounded inset tab menu, system bottom inset. The inset is applied once. |
| BA-2 | The strip contains the adaptive banner sized to its inner width, with non-interactive space above and below separating it from content and tab targets. 16 pt/dp horizontal shell margins and the gap are starting values to confirm on device. |
| BA-3 | When the banner is eligible, the strip is reserved before the request at the adaptive banner's height for that width. Loading leaves it inert. |
| BA-4 | After a no-fill or suppression, the strip is reclaimed at a stable transition: no touch or scroll in progress. |
| BA-5 | Tab frames are identical while the banner is absent, loading, loaded or failed. |
| BA-6 | The banner is hidden for the keyboard, saved-place editing, menus, sheets, dialogs, consent and privacy UI, and any full-screen ad (PR-4). While hidden, its strip is released (BA-10). It returns at a stable transition once none of these conditions holds and BA-7 allows it. |
| BA-7 | The banner is omitted when, with the measured menu height at the current text size, the adaptive banner height for the strip's width, the gaps and the bottom inset, the page viewport would be shorter than 360 pt/dp. The same window can therefore show the banner at default text and omit it at the largest text. 360 is a tunable constant confirmed on device. |
| BA-8 | Menu: the four destinations in today's order, localized labels always visible, today's routes, identifiers and startup destination. Rounded outer surface, filled selected indicator in light and dark appearance, selected-tab accessibility semantics. Targets at least 44 × 44 pt (iOS) and 48 × 48 dp (Android). Labels wrap and the menu grows at large text sizes. |
| BA-9 | iOS: only the owning window hosts the banner view; width is re-evaluated on rotation and window handover. Android: width is re-evaluated on configuration change and window resize. |
| BA-10 | With the banner absent, the viewport extends to the menu; no banner-height gap remains. |
| BA-11 | Keyboard open (Saved Places search or editing): the banner is hidden and the page viewport ends at the top of the keyboard; the focused field and the list's last row can be scrolled into view above it. Keyboard closed: the banner conditions are evaluated again. Editing still active: banner stays hidden, no banner-height gap. Editing ended too: the strip returns at a stable transition and BA-12 holds again. |
| BA-12 | On each of Saved Places, Hourly, Daily and Air scrolled to the end: the last row, chart labels and any bottom action lie entirely above the top of the bottom area, and a tap on the last actionable item runs that item's own handler (not a tab or the banner). Holds with a loaded banner, a late fill, a no-fill and no banner. |

**Acceptance on each platform.** BA-12 and BA-11 on a device, repeated at large text, in compact landscape, with Android gesture and three-button navigation and with the iPhone home indicator.

## Units, validation and analytics

- Each platform gets one App Open unit: `TW_ADMOB_APP_OPEN_IOS` (`TWAdMobAppOpenUnit`) and `TW_ADMOB_APP_OPEN_ANDROID` (`APP_OPEN_AD_UNIT`). Debug builds use Google's documented App Open test unit. In a release build an absent or malformed unit turns only App Open off; the release checks require it once the unit exists. Private inputs follow [private inputs](../docs/operations/private-inputs.md).
- The banner keeps its existing unit. After retirement, release checks require the app ID, banner and App Open units and no longer the native and interstitial units.
- Analytics: both platforms' schemas (`ios/Core/Sources/TWDomain/Ads/AnalyticsSchema.swift`, `android/core-domain/.../analytics/AnalyticsSchema.kt`) add `app_open` to `ad_format` of `ad_lifecycle` and `ad_load_error`, and `show_failed` to `ad_lifecycle` `action`. A presentation error is `ad_lifecycle` `action=show_failed`, `ad_format=app_open`. Banner and App Open loads, impressions and presentation errors are counted separately by build and format under the existing analytics consent rules. After retirement the redesigned build emits no `native` or `interstitial` format.

## Older builds

Installed builds keep resolving their original formats from the unchanged keys. Publishing App Open keys or a redesigned-version condition does not change them. `tw_native_enabled=false` as a default would still remove in-content ads from older builds; that remains a separate decision ([monetization operations](../docs/operations/monetization.md)).
