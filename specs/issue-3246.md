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
| `tw_banner_delay_seconds` | existing | existing | Delay before the banner, unchanged | Unchanged |
| `tw_app_banner_enabled` | only `"true"` enables | `false` | Anchored banner. Served to redesigned versions by a Firebase condition on their version/build ([procedure](../docs/operations/monetization.md)) | Same meaning (2.1.0 and later) |
| `tw_app_open_enabled` | only `"true"` enables | `false` | App Open switch | Not read |
| `tw_app_open_chance` | ASCII digits, 0–100 | `30` | Draw per eligible opportunity, percent | Not read |
| `tw_app_open_daily_cap` | ASCII digits, value fits a signed 32-bit integer | `1` | Impressions per installation per local calendar day | Not read |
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
| RC-6 | `tw_app_open_daily_cap` = absent, `""`, `"-1"`, `"x"`, `"1.5"`, `"99999999999"` | 1 |
| RC-7 | A malformed chance with a valid cap (and the reverse) | Each key falls back independently |
| RC-8 | `tw_banner_enabled=false` with `tw_app_open_enabled=true` | No App Open request or presentation |
| RC-9 | Fetch fails after an earlier activation | The earlier activated values apply |
| RC-10 | No activation ever (fresh offline install) | Defaults: off, 30, 1 |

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

### Evaluation order

At an opportunity the client checks, in this order, and stops at the first failure without drawing:

1. Consent permits requests, `tw_banner_enabled` and `tw_app_open_enabled` are on, and no privacy form is open.
2. A loaded ad exists and was loaded less than 4 hours ago.
3. The day's impression count is below the cap.
4. Draw: an integer `r` uniform in 0–99 from an injected source; show when `r < chance`.

| ID | Case | Result |
| --- | --- | --- |
| AO-1 | Chance 0, all else eligible | Never shown |
| AO-2 | Chance 100 | Shown |
| AO-3 | Chance 30, `r = 29` / `r = 30` | Shown / not shown |
| AO-4 | No loaded ad at the opportunity | Weather opens directly; no draw; a later load serves a later opportunity only |
| AO-5 | Ad loaded 4 hours ago or more | Discarded and reloaded when eligible; this opportunity is skipped |
| AO-6 | Weather becomes ready before a cold-launch ad is ready | Weather opens; the opportunity ends; a later load never covers it |
| AO-7 | Consent revoked, a switch turned off or the privacy form opened while a load is pending | The load result is discarded; no presentation from a stale callback |
| AO-8 | One opportunity | At most one draw and one presentation |

### Allowance

The allowance is a persisted pair (local calendar date, impression count). The date is the device's local date at the impression.

| ID | Case | Result |
| --- | --- | --- |
| AL-1 | Impression callback | Count for today +1, persisted before the next opportunity |
| AL-2 | Restart after one impression, cap 1 | Next opportunity skipped |
| AL-3 | Local midnight passes | Count for the new date is 0 |
| AL-4 | Stored date differs from today (time zone or clock change, either direction) | Count treated as 0 for today |
| AL-5 | One impression, then cap 1→3, chance 100 | Two more impressions today, then skipped |
| AL-6 | Three impressions with cap 3, then cap 3→1 | Next opportunity skipped, also after restart |
| AL-7 | Cap 0 | Never shown; count unchanged |
| AL-8 | Presentation starts | A reservation blocks a second presentation; no count change yet |
| AL-9 | Presentation error | Reservation released, count unchanged, weather opens directly, no second draw for this entry |
| AL-10 | Impression without a dismissal callback (process killed) | Count stays incremented |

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
| BA-6 | The banner is hidden for the keyboard, saved-place editing, menus, sheets, dialogs, consent and privacy UI, and any full-screen ad (PR-4). |
| BA-7 | The banner is omitted when the available height after system bars is below 480 pt/dp (phone landscape, split screen). The threshold is a tunable constant confirmed on device. |
| BA-8 | Menu: the four destinations in today's order, localized labels always visible, today's routes, identifiers and startup destination. Rounded outer surface, filled selected indicator in light and dark appearance, selected-tab accessibility semantics. Targets at least 44 × 44 pt (iOS) and 48 × 48 dp (Android). Labels wrap and the menu grows at large text sizes. |
| BA-9 | iOS: only the owning window hosts the banner view; width is re-evaluated on rotation and window handover. Android: width is re-evaluated on configuration change and window resize. |
| BA-10 | With the banner absent, the viewport extends to the menu; no banner-height gap remains. |

**Acceptance on each platform.** Scroll Saved Places, Hourly, Daily and Air to the end. The last row, chart labels and any bottom action are fully visible above the bottom area; tapping the last actionable item runs its own handler. Repeat with a loaded banner, a late fill, a no-fill, large text and compact landscape; keyboard open/close in Saved Places; Android gesture and three-button navigation; the iPhone home indicator.

## Units, validation and analytics

- Each platform gets one App Open unit: `TW_ADMOB_APP_OPEN_IOS` (`TWAdMobAppOpenUnit`) and `TW_ADMOB_APP_OPEN_ANDROID` (`APP_OPEN_AD_UNIT`). Debug builds use Google's documented App Open test unit. In a release build an absent or malformed unit turns only App Open off; the release checks require it once the unit exists. Private inputs follow [private inputs](../docs/operations/private-inputs.md).
- The banner keeps its existing unit. After retirement, release checks require the app ID, banner and App Open units and no longer the native and interstitial units.
- Analytics: `ad_lifecycle` and `ad_load_error` accept `ad_format=app_open`. A presentation error is `ad_lifecycle` `action=show_failed`. Banner and App Open loads, impressions and presentation errors are counted separately by build and format under the existing analytics consent rules. After retirement the redesigned build emits no `native` or `interstitial` format.

## Older builds

Installed builds keep resolving their original formats from the unchanged keys. Publishing App Open keys or a redesigned-version condition does not change them. `tw_native_enabled=false` as a default would still remove in-content ads from older builds; that remains a separate decision ([monetization operations](../docs/operations/monetization.md)).
