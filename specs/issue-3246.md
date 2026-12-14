# Native ad redesign: fixed banner, floating tabs and App Open (#3246)

Shared behaviour contract for native iOS and native Android. Requirements: [#3246](https://github.com/WizardFactory/TodayWeather/issues/3246) and its [bottom-layout comment](https://github.com/WizardFactory/TodayWeather/issues/3246#issuecomment-7233242157). Delivery: [plan](../plans/issue-3246.md). Visual intent: [layout study](ios-ad-redesign.html) (superseded by AK's 2026-12-01 layout, BA-1), which uses sample weather and simulated ads; Google supplies the real creative, branding and dismissal control. Written against `master` at `211c576df`.

Both platforms implement every numbered case below in their own unit tests and name the case ID in the test. A case that a platform cannot observe in a unit test (for example an SDK callback order) is covered by that platform's hosted or instrumented test instead, named the same way.

## Formats

| Existing surface (both apps) | Redesigned build |
| --- | --- |
| Native cards in Saved Places, Hourly, Daily and Air | Continuous content. Slot markers, native requests, inventory and visit tracking are retired. |
| Interstitial on qualifying Hourly/Daily tab switches | Direct tab selection. Full-screen inventory belongs to app entry. |
| Optional adaptive banner under a full-width tab bar | A rounded, inset tab menu floating above the system inset, with one width-aware adaptive banner in a reserved strip directly above it and a small non-interactive gap (BA-1; AK, 2026-12-01, reference: AdMob iOS app). iOS (#3261): the menu is translucent and the page runs under the banner and the menu. Android (#3270, AK 2026-12-02): the banner strip is a fixed space with no app content under it, the menu is opaque, and each page's viewport ends above the stack (BA-10), at a 1 px hairline in the theme's divider color. Android (#3392, AK 2026-12-09, reference: YouTube Android): the menu is a full-width opaque tab bar attached to the bottom, and the banner spans the window's inner width above it. |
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
| E-8 | Entry from a widget, notification or deep link, cold or warm, whose route is known within the settle period after activation (iOS: 500 ms; Android: before the activity resumes) | No. A route that arrives after the settle period is treated as an ordinary entry: an accepted, documented limit, measured on a real device in O4 |
| E-9 | Return from a hand-off the app started: system settings, store page, mail, browser, share sheet, privacy form. App-level: the next return of the app, from any window or scene, while a hand-off that was pending, launched or showing when the app went to the background has not reported failure. UI the app owns and shows inside itself (a share sheet, a privacy form) counts only while it shows; ad click-throughs follow E-10. After the process ended the platforms differ: Android counts a persisted hand-off mark only when the activity is restored from saved state (a fresh task launch is ordinary); iOS treats the next entry from any scene after a persisted snapshot as a hand-off return. Both err toward skipping one opportunity | No |
| E-10 | Return after an ad click-through (banner or App Open, any number of clicks): the next return of the app is a hand-off return, whether or not the click left the app; the click is an app-level mark that this return consumes (also after the process ended). A click that stayed inside the app therefore skips the next ordinary return's opportunity once: it errs toward skipping one opportunity. A click reported after the background transition, before the next return, joins that return's snapshot. Platforms differ: on Android a banner click mark that does not leave the app within 5 s is cleared (`AppEntries.mainPaused`); iOS keeps the mark until the next return | No |
| E-11 | Two foreground signals for one transition (duplicate callbacks, two scenes) | One opportunity |

### Opportunity window

- **Background return (E-2).** Evaluated once, at the foreground transition, with the state at that moment: an ad that was not loaded at the transition serves a later opportunity, even when its load completes before the evaluation (AO-4).
- **Entry route (E-8).** Routes are known within the settle period after activation: a route that arrives within it makes the entry a route entry. The platform evaluates the opportunity only after that period, so a widget, notification, deep link, URL, user activity or Home Screen quick action that the system delivers just after the foreground transition still skips it. A deliberate interaction during the period ends the opportunity too. A route that arrives after the period is treated as an ordinary entry: it does not undo a presentation already made. This is an accepted, documented limit, because iOS gives no positive signal for an ordinary entry; O4 measures on a real device how late routes arrive. iOS: 500 ms after the scene becomes active (`AppOpenService.routeSettleMs`), because the notification response and URL deliveries can follow the activation. Android delivers the entry intent before the activity resumes, so no period is needed.
- **Cold launch (E-1).** The window opens at process start and closes when the first weather load for the selected place settles: either weather becomes ready (the app holds weather content, cached or fetched, it can show, before that content is drawn) or the load fails and its error or retry prompt is shown. Cold launch is a property of the process: a new activity or scene in a running process is never a cold launch. It is evaluated once, at the first of: an ad finishes loading inside the window, or the window closes. A load completing after the window closed only serves a later opportunity. On Android the Ads SDK starts after the first content draw (#3234), so cold-launch impressions are expected to be rare there; the rule is the same.

### Evaluation order

At the evaluation the client checks, in this order, and stops at the first failure without drawing:

1. Consent permits requests, `tw_banner_enabled` and `tw_app_open_enabled` are on, and no privacy form is open.
2. A loaded ad exists and was loaded less than 4 hours ago.
3. The allowance permits: `d` is not earlier than the stored date and the charged count on `d` (Allowance) is below the cap.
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
| AO-6b | Cold launch without cached weather: the weather request fails (retry prompt shown), then an ad loads | No present call; the ad is kept for a later opportunity |
| AO-6c | The process is running and backgrounded; the activity is recreated on return, then an ad loads | Evaluated as a background return (AO-4): no present call |
| AO-7 | Consent revoked, a switch turned off or the privacy form opened while a load is pending | The load result is discarded; no presentation from a stale callback |
| AO-8 | One opportunity | At most one draw and one presentation |
| AO-9 | An activated `tw_app_open_chance` of 0 (#3349, AK 2026-12-05; Android and iOS) | No App Open request and no loaded ad; an ad loaded or a load pending when the chance becomes 0 is discarded, as in RC-15; a positive chance starts a new load |

### Allowance

The allowance follows the daily cap both apps already enforce for the forecast interstitial (iOS `ForecastAdVisits`, Android `ForecastVisits`), generalized from one display to `tw_app_open_daily_cap` charges. App Open keeps its own record, separate from the interstitial's existing record (`forecast-ad-day.json` on iOS, the `forecast_interstitial` record on Android), so while both formats exist (#3258–#3261) neither consumes the other's allowance. The record is a persisted pair (date, charged count) on the device's local calendar dates:

- An opportunity takes its date `d` once, at evaluation. If `d` is earlier than the stored date (clock or time zone moved back), it is skipped. If `d` is later, the count for `d` is 0.
- The charge is made when presentation is reserved, durably, before the SDK's present call: the count on `d` goes up by one. A presentation error before an impression refunds it.
- The SDK's impression callback (not the start of presentation) reads the clock again. If its date is later than the stored date (the presentation crossed midnight), that date is charged too: the pair becomes (impression date, 1). An earlier impression date changes nothing.
- A reservation that ends without any impression callback because the process ended keeps its charge on its own date only; a later date starts at 0. A charge already moved to an impression date stays there.
- A presentation in progress is also held in memory, so a second opportunity cannot present over it.

The cap compares against charged counts. Impressions are counted separately in analytics (`ad_lifecycle` `impression`); a charge without an impression (AL-10) is possible and intended.

| ID | Case | Result |
| --- | --- | --- |
| AL-1 | Reservation on date `d` | Count on `d` +1, persisted before the present call |
| AL-2 | Restart after one impression, cap 1 | Next opportunity skipped |
| AL-3 | Local midnight passes (today later than the stored date) | Count 0 |
| AL-4 | No stored pair (fresh install) | Count 0 |
| AL-4a | Cap 1: an impression on date A, then on date B, then a time-zone or clock change back to date A | Skipped (A is earlier than B) |
| AL-4b | As AL-4a, then the clock returns to date B | Skipped (count on B is 1) |
| AL-4c | Cap 2, stored (B, 1); reservation on B, then the time zone moves to date A before the impression | Stored (B, 2); a later opportunity on B or A is skipped |
| AL-4d | Cap 1; reservation and presentation start on A at 23:59:59, impression callback on B at 00:00:01 | Stored (B, 1); the next opportunity on B is skipped |
| AL-5 | One impression, then cap 1→3, chance 100 | Two more impressions today, then skipped |
| AL-6 | Three impressions with cap 3, then cap 3→1 | Next opportunity skipped, also after restart |
| AL-6a | One impression with cap 3, then cap 3→1 | Next opportunity skipped (count equals the cap) |
| AL-7 | Cap 0 | Never shown; count unchanged |
| AL-8 | Present call | Called once per opportunity, after the charge is persisted; a failed persist means no present call |
| AL-8a | A second opportunity signal while a presentation is in progress | Ignored: no draw, no present call |
| AL-9 | Presentation error before an impression | Charge refunded; weather opens directly; no second draw for this entry |
| AL-10 | The process ends after the reservation, before any impression callback | The charge stays on the reservation date |
| AL-10a | Cap 1; reservation on A, the process ends before any impression callback, first restart on B | Count on B is 0; the opportunity is evaluated normally |
| AL-10b | Cap 1; reservation on A, impression callback on B persisted as (B, 1), the process ends, restart on B | Stored (B, 1); the opportunity is skipped |
| AL-11 | Two impression callbacks for one presentation | No extra charge |
| AL-12 | Dismissal, with or without an impression callback | The charge stays; the next opportunity is evaluated normally |
| AL-13 | Cap 1 for App Open; the interstitial is shown, then an App Open opportunity the same day (both formats present) | App Open is evaluated with its own count 0; the interstitial's record is unchanged |

### Presentation and return

| ID | Case | Result |
| --- | --- | --- |
| PR-1 | Shown on cold launch | Over the loading surface, before the user can interact with weather |
| PR-2 | Shown on background return | Immediately at the transition, from the entering scene/activity, before interaction |
| PR-3 | SDK close | The same tab, place and scroll position, resumed exactly once |
| PR-4 | Banner while App Open is presented | Hidden while the ad is presented; returns when the presentation ends (closed, or failed to show), with no interaction needed (AK, 2026-12-06, #3372) |
| PR-5 | After dismissal | Preload the next ad when eligible, for a later opportunity |

## Bottom area

The shell owns everything below the page viewport. Pages keep their normal reading margins and add no banner spacer.

| ID | Rule |
| --- | --- |
| BA-1 | A floating stack at the bottom (AK, 2026-12-01, reference: AdMob iOS app), from the top: banner strip (when eligible), non-interactive gap, rounded inset tab menu (on Android since #3392 a full-width tab bar, below), bottom clearance (system bottom inset on Android; on iOS since AK 2026-12-10, `BottomArea.menuBottomOffset(bottomInset:)`: 21 pt on Face ID portrait windows with `21 < bottomInset <= 34`, 8 pt on home-button devices with `bottomInset <= 0`, and `max(8, bottomInset)` on landscape, iPad and larger system exclusions, with no extra bottom padding under the menu surface). The menu never moves; the inset is applied once. **iOS** (#3261): the page runs the full window height and scrolls under the stack; the menu is translucent. **Android** (#3270, AK 2026-12-02): the page ends above the stack, the menu is opaque, and a 1 px hairline in the theme's divider color marks where the page ends; the gap shows the page's background. Since #3392 (AK, 2026-12-09, reference: YouTube Android) the menu is a full-width opaque tab bar attached to the bottom: no side margins, rounded ends or outline, a 1 px hairline in the divider color on its top edge, the one line whether the banner's strip or the page lies above it (CODEX-3393-2); a page over the tabs ends at its own hairline, and so does a page above the keyboard while the keyboard covers the bar. With gesture navigation the bar's surface continues under the navigation inset and its tabs lie above that inset; with three-button navigation the bar ends at the navigation bar. The non-interactive gap belongs to the strip: without a strip the bar meets the page. AdMob's banner guidance lists "Ad overlapping with app content (against policy)": "Banner ads should not float or hover over app content" ([discouraged implementations](https://support.google.com/admob/answer/6275345)), and recommends allocating "a fixed space for the banner ad so that no app content will appear in that space" ([recommended implementations](https://support.google.com/admob/answer/6275335)). iOS keeps the reference layout of #3261: the reference app was approved with it, and AK regards the page passing under the floating banner as a visual effect, not content under the ad (AK, 2026-12-02). Google's guidance also discourages banners placed adjacent to navigation or between interactive content and bottom navigation; AK chose the reference layout with a small non-interactive gap. |
| BA-2 | The strip contains the adaptive banner sized to its inner width. The gap between the menu and the strip, and the strip's margins, are non-interactive and separate the ad from the tab targets ([recommended placements](https://support.google.com/admob/answer/6275335): sufficient, non-clickable separation from menu bars). The opaque banner is requested at and aligned to the menu's width (iOS: 16 pt side margins, at most the menu's 600 pt; Android since #3392: the window's inner width, which is the bar's, with no margins or cap; the request is the widest whole dp whose ad the Ads SDK lays out within the strip's pixels, so the ad, centered by the SDK, leaves fewer pixels than one dp at its sides, the odd one on the right, CODEX-3393-1) and lies 4 pt/dp above the menu's surface (AK, 2026-12-10: tightened from 8 pt/dp to 4 pt/dp on both platforms to match the AdMob iOS reference; on iOS, the floating tab menu also drops its 8 pt bottom padding and uses `BottomArea.menuBottomOffset(bottomInset:)`, sitting 21 pt from the bottom edge on Face ID portrait windows with `21 < bottomInset <= 34`, 8 pt on home-button devices, and `bottomInset` on landscape, iPad and larger system exclusions, which also lowers landscape/iPad/larger-exclusion menus by 8 pt relative to `bottomInset + 8`). **iOS:** page content scrolls under both, and the strip's area outside the ad (the margins beside it and the gap below it) takes the touches of what lies under it. **Android:** the strip is a fixed space; no app content is drawn in it, only the page's background, and nothing of the page lies under it to take touches. Since #3392 the strip has no side margins: the banner and the bar share their edges, and the 4 dp gap at the strip's bottom is the separation from the tab targets. The margins and gaps are starting values to confirm on device. |
| BA-3 | When the banner is eligible, the strip is reserved before the request at the adaptive banner's height for that width. Loading leaves it inert. |
| BA-4 | After a no-fill or suppression, the strip is reclaimed at a stable transition: no touch or scroll in progress. |
| BA-5 | The menu never moves. A fill or failure inside a reserved strip changes nothing outside the strip. Reserving or releasing the strip changes the strip and every scrolling page's content inset (iOS) or viewport (Android, BA-10), and happens only at a stable transition (no touch or scroll in progress) or with the user action that hides the banner (BA-6). On Android, when a reservation shrinks the viewport, the node with the accessibility focus, shown whole before, is kept shown by one scroll of its page in the same frame; Compose keeps the input-focused child in view. |
| BA-6 | The banner is hidden for the keyboard, saved-place editing, menus, sheets, dialogs, consent and privacy UI, any full-screen ad (PR-4), and every page without the tab menu: a page that opens over the tabs and covers the menu (the nationwide weather, nationwide air and weather warning pages, the settings pages and the alarm page), however it opened (AK, 2026-12-08, #3383: the banner shows only on screens that show the tab menu). While hidden, its strip is released (BA-10). It returns at a stable transition once none of these conditions holds and BA-7 allows it. **Scroll position on hide and return (#3388):** when a BA-6 hiding condition releases a tab page's strip (expanding the viewport on Android, shrinking `contentMargins.bottom` on iOS, or closing the keyboard before the strip returns) and clamps that tab's vertical scroll offset near the end of the page, the shell remembers the lost offset for that tab page instance and restores it synchronously (clamped to the new scroll range) in the layout pass when the strip is reserved again—including after opening a page over the tabs through the side menu—so the reader finds the last block whole above the banner stack with no user scroll needed. Restoration is skipped or cleared if the offset was not clamped, if the reader manually scrolled that tab while the banner was hidden, if the tab or place changed, if the content height changed, or if the window resized; a brief hide shorter than the 300 ms quiet period never releases the strip and changes nothing. On Android, restoration reconciles with TalkBack's accessibility-focus shrink scroll (`max` of the two) without double-scrolling. A page that covers the tab menu is the exception: it has no strip of its own and shows no banner, and it does not change the tab's strip underneath. While it shows, the tab's reservation follows the tab's own plan under BA-5, as it would without the page: the page and the dialogs inside it do not affect it, and what hides the banner on the tabs (the keyboard, a dialog, sheet or popup over the tabs, the menus, the exit confirmation, saved-place editing) keeps hiding it while the page shows over it. No banner request is made while a page without the tab menu shows, including one a link opens at launch before any request. After it closes, the tab is as it would be without the page, with its reading position and strip, and a loaded banner that still fits shows again without any interaction and without a new request. **Android** (#3383): such a page ends at the navigation bar's inset with no strip and no banner under it, however it opened (a menu row, a bell, a link, a restored state). **Android** (#3297, #3372): App Open's hold (PR-4) hides only the banner's view, until the presentation ends; its strip follows the ordinary reservation rules, so a wanted strip stays reserved and empty. While the ad is presented over the same window of the activity that presents it, that activity's strip is neither reserved nor released; another activity's strip is unaffected; after a window change the strip is planned for the new window as usual (BA-7 included). |
| BA-7 | The banner is omitted when, with the measured menu height at the current text size, the adaptive banner height for the strip's width, the gaps and the bottom clearance (system bottom inset on Android; `BottomArea.menuBottomOffset(bottomInset:)` on iOS), the page viewport would be shorter than 360 pt/dp. The page viewport is the window height minus the top system inset and minus the whole bottom area (menu block with its padding, the strip with its padding, and the bottom clearance); the page header counts inside the viewport and the keyboard does not count (it hides the banner, BA-6). The same window can therefore show the banner at default text and omit it at the largest text. 360 is a tunable constant confirmed on device. **Android** (CODEX-3393-3): the viewport is counted in the pixels the layout gives it, the window's and the bars' whole pixels less the measured menu and the strip, whose gap and banner are rounded together once and laid out at those pixels; the strip's own layout pass checks it again and shows no banner in a pass that fails it. |
| BA-8 | Menu: the four destinations in today's order, localized labels on one line (full or short, or icons only when neither fits; [tab labels](#tab-labels), #3395), today's routes, identifiers and startup destination. Rounded outer surface, filled selected indicator in light and dark appearance, selected-tab accessibility semantics. **Android** (#3392, AK 2026-12-09): a full-width opaque bar with square edges instead of the rounded surface; labels stay under the icons; the selected tab shows its filled icon and a semibold label, the others their outlined icons, with no pill; with high-contrast text a 2 dp line in the text color at the bar's top edge over the selected tab marks it without relying on color or weight. Targets at least 44 × 44 pt (iOS) and 48 × 48 dp (Android). The menu grows with the label line at large text sizes; a label never wraps ([tab labels](#tab-labels)). |
| BA-9 | iOS: only the owning window hosts the banner view; width is re-evaluated on rotation and window handover. Android: width is re-evaluated on configuration change and window resize. |
| BA-10 | With the banner absent, the viewport extends to the menu; no banner-height gap remains. **iOS:** every scrolling page's bottom content inset and scroll-indicator inset equal the floating stack (menu with its 4 pt top padding and `BottomArea.menuBottomOffset(bottomInset:)`, plus the banner strip while a strip is reserved), so scrolled to the end the last row ends above the banner, or above the menu without one. **Android:** every page's scroll viewport ends at the stack's top (the same stack), in every input mode, so nothing scrolls under the banner or the menu and scrolled to the end the last row sits right above the stack; a page over the tabs, which covers the menu and has no strip (BA-6), ends at the navigation bar's inset. |
| BA-11 | Keyboard open (Saved Places search or editing): the banner is hidden and the page viewport ends at the top of the keyboard; the focused field and the list's last row can be scrolled into view above it. Keyboard closed: the banner conditions are evaluated again. Editing still active: banner stays hidden, no banner-height gap. Editing ended too: the strip returns at a stable transition and BA-12 holds again. |
| BA-12 | On each of Saved Places, Hourly, Daily and Air scrolled to the end: the last row, chart labels and any bottom action lie entirely above the top of the bottom area, and a tap on the last actionable item runs that item's own handler (not a tab or the banner). Holds with a loaded banner, a late fill, a no-fill and no banner. |

**Acceptance on each platform.** BA-12 and BA-11 on a device, repeated at large text, in compact landscape, with Android gesture and three-button navigation and with the iPhone home indicator.

### Tab labels

AK, 2026-12-09 (#3395, delivered in #3396 Android and #3397 iOS), after captures on the smallest supported windows: a tab label that would wrap uses a short label; if a short label would also wrap, the tabs show icons only.

- **One form for the whole menu.** **Full:** every tab's full label fits on one line in its own tab's width as the layout gives it (equal shares can differ by a pixel), in both the regular and the selected weight, at the current text size. **Short:** the full labels do not all fit, but every short label does. **None:** neither form fits; the four tabs show icons only. The form is decided again when the width, the text size, Bold Text (Android: the font weight adjustment) or the language changes.
- **Accessible name.** Each tab's accessible name (VoiceOver, TalkBack) is its full label in every form, and the only one read for the tab: the visible label and the icon are not read beside it. On iOS, the Large Content Viewer also shows the full label with the tab's glyph.
- **Height and layout guarantees.** The menu's height follows the form (icons only is shorter) and takes the tallest shown label across both weights so switching tabs never changes it (BA-5); the form and the height follow the width the menu is laid out in, and the bottom stack and strip move with it in the frame the form changes, the first frame of a launch or a recreation included. **iOS:** the form and height are decided synchronously so the first body, page inset and strip follow a new form without truncating a frame. **Android:** the page viewport's bottom padding updates in that same layout pass; BA-7 holds in that frame too — a strip whose layout fails BA-7 or differs from its plan immediately withdraws its report and detaches/hides any platform banner view so nothing draws, stays visible or requests until a later matching layout places the strip again (BA-5); a page's accessibility-focus scroll adjustment (`PageViewport`) commits only from its placed size (never speculative intermediate measures), reads live cover state at measure and placement so a cover opening in the same frame as a shrink never scrolls the covered page, and uses the viewport's whole change (the window's and the menu's together).
- **German Locations label.** "Favoriten" replaces the imported text ("Niederlassungen", a company's branch offices, until #2613 changed the client catalog to "Orte") in the Android and iOS catalogs; "Orte" is its short label; the legacy server's catalog is not changed.
- **Short labels.** Where the short label is the full label, it is repeated.

| Catalog | Locations | Hourly | Daily | Air |
| --- | --- | --- | --- | --- |
| ko | 즐겨찾기 | 시간별 | 일별 | 대기 |
| en | Places | Hourly | Daily | AQI |
| ja | お気に入り | 時間別 | 日別 | 大気 |
| zh-Hans | 收藏 | 逐时 | 每日 | 空气 |
| zh-Hant | 收藏 | 逐時 | 每日 | 空氣 |
| de | Orte | Std. | Tage | AQI |

Tests choose the form from the measured fit for each catalog at the default text size on the smallest supported window (Android 320×480 dp, iPhone SE 375×667 pt), at a size where only the short labels fit and at one where none fits, and on one screen as the width, the text size and Bold Text change, and fail if a label is drawn on more than one line, cut or ellipsized from the very first layout.

## Units, validation and analytics

- Each platform gets one App Open unit: `TW_ADMOB_APP_OPEN_IOS` (`TWAdMobAppOpenUnit`) and `TW_ADMOB_APP_OPEN_ANDROID` (`APP_OPEN_AD_UNIT`). Debug builds use Google's documented App Open test unit. In a release build an absent or malformed unit turns only App Open off; the release checks require it once the unit exists. Private inputs follow [private inputs](../docs/operations/private-inputs.md).
- The banner keeps its existing unit. After retirement, release checks require the app ID, banner and App Open units and no longer the native and interstitial units.
- Analytics: both platforms' schemas (`ios/Core/Sources/TWDomain/Ads/AnalyticsSchema.swift`, `android/core-domain/.../analytics/AnalyticsSchema.kt`) add `app_open` to `ad_format` of `ad_lifecycle` and `ad_load_error`, and `show_failed` to `ad_lifecycle` `action`. A presentation error is `ad_lifecycle` `action=show_failed`, `ad_format=app_open`. Banner and App Open loads, impressions and presentation errors are counted separately by build and format under the existing analytics consent rules. After retirement the redesigned build emits no `native` or `interstitial` format.

## Older builds

Installed builds keep resolving their original formats from the unchanged keys. Publishing App Open keys or a redesigned-version condition does not change them. `tw_native_enabled=false` as a default would still remove in-content ads from older builds; that remains a separate decision ([monetization operations](../docs/operations/monetization.md)).
