# TodayWeather Google monetization (#2654)

TodayWeather Cordova uses Firebase Analytics/GA4 as its measurement layer, AdMob
as the revenue source and Crashlytics for crash health. Remote Config controls
the existing banner; PostHog remains deferred to [#2655](https://github.com/WizardFactory/TodayWeather/issues/2655).
No new interstitial, purchase or widget flow is introduced.

AK decided on 2026-11-26 that no new Cordova build will be released on any store, including a fallback or rollback build. Cordova-specific steps below (banner policy, experiments, the #2871 store-release step) apply only to installed 1.x versions. Remote Config changes still reach those installed builds; code changes reach users only through the native apps.

## Repository behavior and assets

- [Event dictionary](../../client/analytics/events.md): fixed enum/field allowlist, no raw location/identity/error labels, route-screen deduplication.
- [Remote Config parameter fragment](../../client/analytics/remote-config-defaults.json): merge these two parameters into the existing template; never replace an account template wholesale.
- [Experiment specification](../../client/analytics/banner-experiment.json): a draft 0-vs-30-second first-banner-delay experiment, not a deployable Firebase REST payload.
- [Daily monetization query](../../client/analytics/daily-monetization.sql) and [retention query](../../client/analytics/retention.sql): GoogleSQL templates requiring the actual dataset and parameters. The daily query counts impressions, not revenue; see [measurement sources](#measurement-sources).

The pinned `cordova-plugin-firebasex-config@2.0.2` shares Firebase SDK versions
with existing modules. Config is fetched once per WebView service lifetime with
a 10-second SDK timeout, one-hour minimum interval and 12-second application
deadline. Activated cache is read before fetch. First show and the once-per-WebView
exposure wait for fetch completion, failure or that deadline; a disabled cache
can hide immediately. Delay is still measured from service creation, so both
experiment arms share the same bounded config wait. Failure retains the valid cache
or local defaults; callbacks after the deadline cannot change policy. Missing
SDK leaves defaults. Invalid pairs are rejected atomically.

| Parameter | Local default | Accepted values | Effect |
| --- | --- | --- | --- |
| `tw_banner_enabled` | `true` | `true`/`false` | Remote kill switch; can only restrict existing SDK/screen eligibility. |
| `tw_banner_delay_seconds` | `0` | integer 0..120 | Earliest banner opportunity since service creation. Guide/start hiding remains authoritative. |

### Native apps (Android and iOS 2.0.x)

The native apps read the same pair plus per-format switches (#3041, #3059, #3211, #3258, #3260); Android builds with #3262 and iOS builds with #3263 (2.2.0 on both platforms) no longer read the native card's and the interstitial's switches ([which build reads which key](#which-builds-read-which-keys)). Remote Config applies at app open from the stored activated values, then after the fetch; iOS also activates published changes to the format switches and `tw_banner_enabled` in an open app (Realtime API), and for App Open alone also its keys and a `tw_banner_delay_seconds` change (the other formats keep their running state until a format change arrives), and applies them from a fetch that answers after the 12-second deadline; the delay stays as it was at the deadline.

| Parameter | Local default | Accepted values | Effect in the native apps |
| --- | --- | --- | --- |
| `tw_banner_enabled` | `true` | `true`/`false` (whole pair) | Every ad format of the build off when `false`: the native card, the interstitial and the anchored banner in Android builds before #3262 and iOS builds from #3216 before #3263 (iOS 2.1.0 and earlier); the anchored banner and App Open in Android builds with #3262 and iOS builds with #3263 (2.2.0 and later). iOS builds from #3061 to before #3216 apply it to no format; Cordova clients apply it to their banner. |
| `tw_banner_delay_seconds` | `0` | integer 0..120 (whole pair) | Android: the anchored banner waits this long after the app opened, and in builds before #3262 the native card and the forecast interstitial too; App Open does not (see `tw_app_open_enabled`). iOS: the anchored banner only. |
| `tw_app_banner_enabled` | `false` | `true`/`false`; anything but `true` is off | The anchored adaptive banner (#3211), in a reserved strip directly above the tab menu (a floating rounded menu on iOS; a full-width tab bar on Android since #3392, AK 2026-12-09, with the banner at the window's inner width). iOS from #3261 (AK, 2026-12-01): a translucent menu, the page scrolling under the banner and the menu. Android from #3270 (AK, 2026-12-02; #3259 had placed it below the menu): an opaque menu, the strip a fixed space with no app content under it, as AdMob's banner guidance asks, and the page ending above the stack; omitted when the window is too short ([spec](../../specs/issue-3246.md#bottom-area)). |
| `tw_native_enabled` | `true` | `true`/`false`; anything but `true` is off | The in-content native card. Read by the builds that have one: Android before #3262 (2.0.0 to 2.1.0) and iOS before #3263 (up to 2.1.0). Android builds with #3262 and iOS builds with #3263 (2.2.0 and later) neither register a default for it nor read it. |
| `tw_interstitial_enabled` | `true` | `true`/`false`; anything but `true` is off | The forecast interstitial. Same builds as `tw_native_enabled`. |
| `tw_interstitial_chance` | `30` | integer 0..100 (ASCII digits); anything else uses `30` | Chance in percent that an eligible repeat Hourly/Daily transition shows the forecast interstitial (#3213); `0` never, `100` every eligible transition, still at most one display per day. Read by Android 2.1.0 (not by 2.0.x, nor by builds with #3262) and by iOS from #3213 until #3263 (not by iOS 2.2.0 and later). Each draw reads the current value: Android from the activated values at opening and from a fetch that answers after the 12-second deadline; iOS also from published changes in an open app (Realtime API). A chance-only change does not restart ad loading. |
| `tw_app_open_enabled` | `false` | `true`/`false`; anything but `true` is off | App Open ad on a genuine app entry ([spec](../../specs/issue-3246.md), #3258). Read by the Android builds with #3258 and the iOS builds with #3260 and later; not read by Android 2.1.0, iOS 2.1.0 or earlier builds. `tw_banner_enabled=false` stops it too, also when the stored activation or a fetch answers after the 12-second deadline (the other formats keep the policy of the deadline; App Open takes both values from one activation together); `tw_banner_delay_seconds` does not delay it. Turning either off discards a loaded or loading ad. |
| `tw_app_open_chance` | `30` | integer 0..100 (ASCII digits, leading zeros allowed); anything else uses `30` | Chance in percent that an eligible entry shows App Open; read again at every entry from the activated values, also after the 12-second deadline (iOS also from published changes in an open app, Realtime API). At `0` builds with #3349 (Android in PR #3348, iOS in PR #3350) send no App Open request and drop an ad already loaded; a positive value starts a load again (AO-9). Same builds as `tw_app_open_enabled`. |
| `tw_app_open_daily_cap` | `1` | ASCII digits of any length, read as a 64-bit count (values above 9223372036854775807 saturate to it); anything else uses `1` | App Open charges per installation per local calendar day; `0` never shows. App Open keeps its own count, separate from the interstitial's daily cap (an installation updated from an older build keeps that build's interstitial record, which Android builds with #3262 and iOS builds with #3263 never read). Each entry compares the current cap; lowering it stops further requests for the day but keeps an ad already loaded for a later day or a raised cap. Same builds as `tw_app_open_enabled`. |

Builds with both formats do not arbitrate between the banner and the native card: both `true` shows both. A build serves the banner only with the banner's ad unit (`TW_ADMOB_BANNER_ANDROID`, `TW_ADMOB_BANNER_IOS`, private inputs). App Open needs `TW_ADMOB_APP_OPEN_ANDROID` in the Android release build and `TW_ADMOB_APP_OPEN_IOS` (Info.plist `TWAdMobAppOpenUnit`) in the iOS release build; without it, or with a malformed value, App Open stays off whatever `tw_app_open_enabled` says. From #3263 (iOS 2.2.0) `ios/tools/ads/check_release.py` requires the iOS unit for a release archive (before, it validated the unit only when set; plan D4 of [#3246](../../plans/issue-3246.md)); at runtime a missing one still turns off only App Open. On iOS App Open waits for the same UMP answer and Ads SDK start as the other formats, so a cold-launch App Open is shown only when its ad loads before the first weather (cached or fetched) is ready; a return from the background is the usual opportunity. What Android release packaging requires (`releaseAdsMissing` in `android/app/build.gradle.kts`; Google's sample IDs count as missing):

| Android build range | Required ad inputs |
| --- | --- |
| 2.0.0 and 2.0.1 (before #3211) | App ID, native unit, interstitial unit |
| #3211 up to before #3262 (2.1.0 and `master` with #3258 and #3259) | App ID, native unit, interstitial unit, banner unit |
| #3262 and later | App ID, banner unit, App Open unit (`checkReleaseAds`, plan D4 of [#3246](../../plans/issue-3246.md)), each in its AdMob format (`ca-app-pub-<16 digits>~<10 digits>` for the app ID, `ca-app-pub-<16 digits>/<10 digits>` for a unit); the native and interstitial units are not read |

What the iOS release archive check requires (`ios/tools/ads/check_release.py` on the archived `TodayWeather.app`; placeholders and Google's test IDs count as missing):

| iOS build range | Required ad inputs |
| --- | --- |
| #3059 up to before #3211 | App ID, native unit, interstitial unit |
| #3211 up to before #3260 (2.1.0; `ios/v2.1.0` does not read the App Open unit) | App ID, native unit, interstitial unit, banner unit |
| #3260 (`22dbee800`) up to before #3263 (`master` only, no release) | App ID, native unit, interstitial unit, banner unit; the App Open unit validated when set, not required |
| #3263 and later (2.2.0) | App ID, banner unit, App Open unit, each in its AdMob format and from the app ID's publisher, banner and App Open distinct, and a marketing version of 2.2.0 or later (`test_check_release.py`); `TW_ADMOB_NATIVE_IOS` and `TW_ADMOB_INTERSTITIAL_IOS` are not in the build. At runtime the app needs the app ID and the banner unit to serve any ad |

#### Which builds read which keys

Installed builds keep the keys they shipped with: publishing a value changes only the builds that read it. Retiring a format in a new build leaves the published meaning of its keys in force for every older build still installed (spec "Older builds" of [#3246](../../specs/issue-3246.md)).

| Build range | `tw_banner_enabled`, `tw_banner_delay_seconds` | `tw_native_enabled`, `tw_interstitial_enabled` | `tw_interstitial_chance` | `tw_app_banner_enabled` | `tw_app_open_enabled`, `tw_app_open_chance`, `tw_app_open_daily_cap` |
| --- | --- | --- | --- | --- | --- |
| Android 2.0.0 (200003) and 2.0.1 (200010) | read | read | — | — | — |
| Android 2.1.0 (201001, `android/v2.1.0`) | read | read | read | read | — |
| Android `master` with #3258 and #3259, before #3262 (no release) | read | read | read | read | read |
| Android 2.2.0 (202000) and later, with #3262 | read | — (no default registered) | — | read | read |
| iOS native builds from #3061 before #3263 (2.0.x, 2.1.0; TestFlight 2.1.0 (1) included) | read; applied to a format from #3216 | read | read from #3213 | read from #3216 | — (read from #3260, no release yet) |
| iOS 2.2.0 and later, with #3263 | read | — (no default registered) | — | read | read |

The Android release that carries #3262 must have a version and `versionCode` that no older build shares, so the conditional `tw_app_banner_enabled=true` of the redesigned builds (plan D1 and D3 of [#3246](../../plans/issue-3246.md)) reaches only it. The iOS release that carries #3263 is 2.2.0 (AK, 2026-12-03); the archive step sets the version (`TW_IOS_VERSION`, [iOS release](../../ios/README.md)), and the condition serves `tw_app_banner_enabled=true` to iOS app version 2.2.0 and later. iOS 2.1.0 (1) on TestFlight stays an old-format build. Leave the native and interstitial keys and their values in the template while older builds are installed.

On Android, UMP consent starts as soon as the tabs open (after the start page), while the Google Mobile Ads SDK start (`MobileAds.initialize`, traced as `ads.startSdk`) is deferred until after the activity's first content draw, a 1-second minimum delay (not waiting for user input), and a main-thread idle point (capped at 3 seconds total after the first content draw, even if the post-frame delay runs late) so `WebViewChromium.init` does not block early post-launch interactions (#3234). `tw_banner_delay_seconds` is still measured from app open, and consent and analytics rules are unchanged; in the builds before #3262, because the SDK becomes ready later, more first visits to a tab can finish without a preloaded native card (`specs/android-native-slot-reach.md`).

The native-card builds released before #3216 (merge `c460c76c5`) have no banner and do not read `tw_app_banner_enabled`. These are Android 2.0.0 and 2.0.1, and the iOS builds from #3061 (merge `39385687a`, which removed the early banner) up to but excluding `c460c76c5`. They still read `tw_native_enabled`, so `false` published to every user leaves them without any in-content ad. To serve the banner instead of the native card:

1. Identify the banner-capable release of each app by an identifier the older builds do not share. Firebase conditions evaluate the app version and the build number, one condition per Android or iOS app. `master` at `c460c76c5` still carries Android `2.0.1`/`200010`, the same as the store release, so the banner-capable Android release needs a new `versionCode` (Firebase's build number), and usually a new version name as well. For iOS, take the version and build from the release record, because the archive step sets them. If no identifier separates the builds, keep the native card until such a release ships.
2. Publish `tw_app_banner_enabled=true` and `tw_native_enabled=false` as conditional values under that condition only. Keep the defaults (`false` and `true`) for everyone else.
3. Roll back the switch on the same condition. Either remove both conditional values, or publish `tw_app_banner_enabled=false` and `tw_native_enabled=true` under it. Changing only the default, or only the banner value, leaves the conditional native-off value in force.

Keep the condition and the defaults while the banner is served. Removing the condition reverts the banner-capable builds to the defaults, the native card, so it is a rollback. Publishing `tw_native_enabled=false` as the default turns the card off in every older build still in use, which have no banner to replace it. That is a separate decision to give up in-content ads in those builds, not a cleanup step.

This switch and its rollback apply only to builds that have both formats: Android 2.1.0 up to before #3262, and iOS from #3216 until #3263 (up to 2.1.0). Android builds with #3262 and iOS builds with #3263 (2.2.0 and later) have no native card and ignore `tw_native_enabled`, so nothing above brings an in-content ad back to them. Their formats are the banner and App Open, and nothing replaces a format that is switched off:

- `tw_app_banner_enabled=false` (or removing its conditional `true`) leaves only App Open, which is off by default (`tw_app_open_enabled`). With both off these builds show no ad.
- To roll back App Open, publish `tw_app_open_enabled=false` (or lower `tw_app_open_chance` / `tw_app_open_daily_cap`); the banner keeps its own switch.
- To stop every format in these builds (Android 2.2.0, 202000, and later; iOS 2.2.0 and later), publish `tw_banner_enabled=false` (Emergency hide below). iOS builds with #3216 (merge `c460c76c5`, 2026-11-26), 2.1.0 included (`ios/v2.1.0`, whose `Monetization.refreshEligibility` gates the native card and the interstitial on `tw_banner_enabled`), stop every format with it too. Only the iOS builds from #3061 (merge `39385687a`) up to before #3216, the 2.0.x store builds made before 2026-11-26, apply `tw_banner_enabled` to no format: for them also publish `tw_native_enabled=false` and `tw_interstitial_enabled=false`, and restore both when the stop ends.
- Serving them in-content ads again takes a new release; there is no remote switch for it. Keep the condition that serves `tw_app_banner_enabled=true` to these builds while they are installed.

Rollback: end the experiment and restore `true`/`0`; restart/fetch on the client.
Emergency hide: publish `tw_banner_enabled=false`. On iOS it stops every format from #3216 on (2.1.0 and 2.2.0 and
later); the builds from #3061 up to before #3216 also need `tw_native_enabled=false` and `tw_interstitial_enabled=false`
(see above). Offline clients retain their
last activated policy, so remote rollback is not instantaneous. Normal fetch
may be cached for an hour. No claim of a remotely immediate global kill switch.

## Console/account verification

Browser inspection on 2026-10-01 KST identified the TodayWeather Firebase project
and an existing Blaze plan. At initial inspection its Integrations screen showed
Google Analytics disabled and BigQuery linked but exporting no data. These are
dated observations, not evidence that revenue integration already works.

During authorized setup on that date, GA4 was enabled under the existing
TodayWeather Analytics account and native Android/iOS streams were created.
Analytics export was enabled for both streams in the existing BigQuery project
using the console's US region default; daily export was enabled while streaming
and advertising-ID export remained disabled. New export settings do not prove
that daily event tables or monetary values have arrived.
The linked GA4 property's reporting timezone was verified as Korea (GMT+09:00)
and its display currency as USD, matching the query assumptions. Dataset region
and reporting timezone are separate settings.

1. Link the intended GA4 property/account, verify Android/iOS streams against the
   release config, and record property timezone/currency. Do not create a second
   production property accidentally. Confirm existing AdMob app IDs/ad-unit IDs
   map to the same native apps. Do not copy keys into reports or Git.
2. Link each TodayWeather AdMob app to the verified Firebase app. Ensure Analytics
   is enabled; follow the official [automatic revenue integration](https://firebase.google.com/docs/analytics/measure-ad-revenue).
   Do not bridge native paid callbacks to `ad_impression` as a second source.
3. Enable Analytics BigQuery daily export for the intended app streams in the
   existing project/dataset. Confirm region, storage/scan billing and access
   before new provisioning. Verify completed daily tables, not just a linked card.
4. Verify Crashlytics Android/iOS app registrations and release symbols/mapping
   upload. Check crash-free users and sessions separately from Analytics revenue.
5. Merge parameter defaults without altering unrelated parameters/conditions.
   Prepare an inactive Firebase A/B draft, exclude development/test builds and
   verify SDK/device assignment before publishing/starting. Start only after
   baseline data exists.

## Device acceptance

Use test ads for development and never click production ads for verification.
Record app version, platform, stream ID, timestamp and sanitized evidence:

- Android and iOS physical devices: DebugView screen transitions, location
  authorization observations, weather fetch/load outcomes and favorite changes.
- Consecutive same route emits once; navigation away/back emits again. No raw
  address/coordinates/token appears in custom params.
- Analytics collection disabled/consent denied: no delivered custom events,
  weather still usable, ad eligibility follows UMP independently. Restart to
  verify persisted collection settings. Audit native automatic events separately.
- Test crash in a dedicated debug build (SDK `FirebasexCrashlytics.sendCrash`):
  restart and confirm Crashlytics receipt/symbolication. Do not expose a crash
  button in production.
- Offline config startup, invalid config, timed-out callback, guide hide while
  delay is pending, orientation recreation and remote hide/restore all preserve
  screen intent. Validate native layouts on devices.
- Confirm one `ad_lifecycle` `impression` per SDK impression for each ad format.
  The automatic `ad_impression` in DebugView confirms AdMob/Firebase linkage only;
  it never reaches BigQuery. Test ads may yield zero/no eligible revenue;
  production revenue evidence requires real eligible traffic, not fabricated data.
- Rotate twice while a destroy/create callback is pending; recreation stays serialized.
  Native load failure must release the pending callback, and a stale callback must
  not show after disabling ads. AdMob banner requests retain five-second spacing
  in JS; the native silent-return interval is disabled so every issued load can
  settle by event/error. Removing a banner cancels any scheduled load.
- A/B test devices report native experiment assignment and the applied parameter.
  Exposure is an opportunity diagnostic, not proof of physical impression.

## Metrics and experiment interpretation

### Measurement sources

GA4 does not export the automatic AdMob `ad_impression` event to BigQuery, and the
default integration passes no value or currency with it
([GA4 automatically collected events](https://support.google.com/analytics/answer/9234069)).
A BigQuery query over `ad_impression` therefore returns no rows and no revenue even
when AdMob reports impressions and earnings. Each number has one source:

| Number | Source | Split by |
| --- | --- | --- |
| Estimated earnings, impression RPM (eCPM) | AdMob report or API | Date, platform, ad format (`FORMAT`) |
| Requests, matched requests, impressions, match rate, show rate | AdMob report or API | Date, platform, format, app version (`APP_VERSION_NAME`) |
| Impressions per reporting installation | [daily query](../../client/analytics/daily-monetization.sql) over the apps' `ad_lifecycle` `impression` events | Date, platform, version group (`cordova` = 1.x, `native` = 2.0+, `other` = older or missing), format |
| Next-day return rate | Same daily query | Date, platform, version group (not format) |

The `ad_lifecycle` events come from the Mobile Ads SDK impression callbacks and
are exported because the apps log them. They cover only installations with
Analytics collection on (an opt-in, or the native apps' region default since
#2660), so their totals are lower than AdMob's; use them for
per-installation rates, not totals. Do not use show rate (impressions/matched)
as an engagement metric: it depends on how many ads an app preloads, not only on
what users see. Placement and frequency decisions use impressions per reporting
installation with the next-day return rate as the guardrail.

Use the GA4 property's `event_date` timezone; the retention and daily queries
assume Asia/Seoul for completed-window checks and must be changed if the property
differs. Active installations are distinct non-null installation pseudonyms with
`is_active_user=true` in completed daily exports; they are not a person count.
Rates divide by reporting installations: active installations that sent at least
one event carrying `measurement_version` that day (any value type; iOS Cordova
stores it as a double). Automatic events also come from installations that can
never report `ad_lifecycle`: Cordova builds before 1.1 (on 2026-11-14..25 most
of the Cordova actives, Android 1.0.8 and iOS 1.0.10) and sessions without the
apps' measurement events. Counting them would understate impressions per
installation. `active_installations` stays in the output for context.
The next-day return rate is the share of a day's reporting installations active
again the next day on the same platform, with any event; it stays NULL until the next day's export table
exists (read from the dataset's `INFORMATION_SCHEMA.TABLES`, so the query needs
metadata read access) and that day has ended. Late events can still raise it, so rerun the last
three days. A return counts in either version group, so an update from 1.x
to 2.x counts as a return when the installation pseudonym survives it (not
verified on devices). Exclude known developer and team installations: the
templates drop every event, native automatic events included, of an installation
pseudonym that carried `traffic_type=development` or `internal` or integer
`debug_mode=1`, or that ran a native version before its release
([team installations](#team-installations-3228)). Consent loss,
identity reset/reinstall and filtered samples limit comparison with AdMob.

### Team installations (#3228)

The queries drop all events of a team installation, on every date, by two signals
(AK, 2026-11-27):

- **`traffic_type=internal`.** It is sent by Release builds with real ad units
  (debug builds and test units send `development`). On Android, the app is tagged
  `internal` only for the team's sideload paths, by the installer that
  `PackageManager.getInstallSourceInfo()` reports: none (`adb install -r` on the
  API 36 emulator recorded none), `com.android.shell`, or a package installer
  (`com.android.packageinstaller`, `com.google.android.packageinstaller`; an APK
  opened from Downloads on the emulator recorded the latter). Google Play and
  every other installer give `production`, because real users arrive through them
  too: a phone moved with Samsung Smart Switch (believed to report
  `com.sec.android.easyMover`; not verified on a device), Galaxy Store or another
  store. An `internal` tag would drop them on every date. A failed read gives
  `production`. On iOS,
  the app is tagged `internal` when its bundle carries `embedded.mobileprovision`
  (Xcode, ad hoc, enterprise; Apple strips it from store downloads), or when the
  App Store receipt is TestFlight's `sandboxReceipt`. The receipt name comes from
  `Bundle.appStoreReceiptURL`, deprecated from iOS 18. StoreKit 2's
  `AppTransaction` was tried first and gave no answer on a TestFlight install on
  the team iPhone XR (`storekitd`: no context to handle authentication). Both
  checks run synchronously at launch. An installation that sent `internal`
  (or `development`, or `debug_mode=1`) in any daily table since the export began
  is dropped entirely, on every date.
- **Release-date rule.** The queries' `release_dates` list holds each native
  version's production release. An installation that ran a listed version before
  that release is a team installation. The queries' `excluded` step reads both
  signals in every daily table since the export began (2026-10-01), not only the
  reported range, and no streaming tables (`events_intraday_*`). This covers Play testing tracks, whose installs come from Play
  and are tagged `production`: the [release runbook](android-release.md#7-store-declarations-and-test-tracks)
  promotes the same APK from internal testing to open testing to production. It
  also covers TestFlight builds of unreleased versions. A version with no
  release time (`NULL`) is unreleased, and every installation that ran it counts.

Known limitations, accepted:

- Real users on Play's open testing track, and any external TestFlight testers,
  who ran a version before its production release are excluded too. The open
  test window is short (AK, 2026-11-27).
- A team phone running a store build from Play or the App Store sends
  `production`, and after the release it cannot be told from a real user. So does
  a team device that installed a released build through another installer
  outside the Android allowlist.
- Older native builds (Android 2.0.0 and 2.0.1, iOS 2.0.1 to 2.0.3, TestFlight
  2.0.4 (1) and (2)) send no `internal`. Before their release the release-date
  rule covers them; after it, sideloaded or TestFlight copies of those versions
  count as users.

**Release dates.** Add a native version to the list when its first build is
distributed, with `NULL`. Set its time when production serves it, with the
source in the table below. These are release steps in the
[Android runbook](android-release.md#8-production-rollout) and the
[iOS release section](../../ios/README.md#analytics-release-list). The list is
repeated in the three queries, because BigQuery runs each template on its own.
`client/test/monetization.test.cjs` fails when the copies differ, a version is
listed twice, or this table does not name the same versions and days. A version
missing from the list is not checked.

The time compared is `event_timestamp`, and also `event_date` against the
release day. GA4's schema page defines `event_timestamp` as the time Google
Analytics received the event. A sample of this export (native events of
November, checked 2026-11-27) behaved like device times: timestamps differed per
event within an installation, and the server offset was a few seconds at most.
An event dated the release day that was logged before the release time and
received after it counts as after the release.

| Platform | Version | Production release (KST) | Source |
| --- | --- | --- | --- |
| Android | 2.0.0 | 2026-11-20 17:00 | Play Console production release history (read 2026-11-24) |
| Android | 2.0.1 | 2026-11-24 13:39 | Play Console publishing overview ([dated release record](https://github.com/WizardFactory/TodayWeather/blob/7afcd55cea873b97650c2ee861ef2cf23a48d95d/gtm/log.md)) |
| iOS | 2.0.1 | 2026-11-21 (day only, from 00:00) | Apple lookup API release date ([dated release record](https://github.com/WizardFactory/TodayWeather/blob/7afcd55cea873b97650c2ee861ef2cf23a48d95d/gtm/log.md)) |
| iOS | 2.0.2 | 2026-11-24 (day only, from 00:00) | App Store install of 2.0.2 in the GA4 export at 00:08 KST on 2026-11-24, the version's first day there; the GTM log's 10:48 KST is the phased-release start, not availability |
| iOS | 2.0.3 | 2026-11-25 00:05:47 | Apple lookup API `currentVersionReleaseDate` 2026-11-24T15:05:47Z (read 2026-11-27) |
| iOS | 2.0.4 | not released | TestFlight builds only; builds (2) and later hold unmerged #3228 code and must not ship |
| Android | 2.1.0 | 2026-12-03 05:51 | Play Console submission 479 (production and open testing, 201001): published 2026-12-03 05:51 KST (read 2026-12-03; [`android/v2.1.0`](https://github.com/WizardFactory/TodayWeather/releases/tag/android/v2.1.0)) |
| iOS | 2.1.0 | 2026-12-03 05:51:38 | App Store Connect API release request for 2.1.0 (1) without phased release, sent 05:51:38–05:51:47 KST; READY_FOR_SALE read back at 05:52:07 KST (release operator's session record; Apple lookup still showed 2.0.3 then) |
| iOS | 2.2.0 | not released | TestFlight builds (1) and (2) only; superseded by 2.2.1 before production release |
| iOS | 2.2.1 | 2026-12-16 23:23:24 | Apple lookup API `currentVersionReleaseDate` 2026-12-16T14:23:24Z (read 2026-12-18; [`ios/v2.2.1-rc.2`](https://github.com/WizardFactory/TodayWeather/releases/tag/ios/v2.2.1-rc.2)) |
| Android | 2.2.2 | 2026-12-24 10:04 | Play Console production release history, build 202020 (read 2027-01-01); minute precision, with `:00` representing the start of the minute ([`android/v2.2.2-rc.1`](https://github.com/WizardFactory/TodayWeather/releases/tag/android/v2.2.2-rc.1)) |
| iOS | 2.2.2 | 2026-12-24 09:52:34 | Apple lookup API KR `currentVersionReleaseDate` 2026-12-24T00:52:34Z, build 1 (read 2027-01-01; [`ios/v2.2.2-rc.1`](https://github.com/WizardFactory/TodayWeather/releases/tag/ios/v2.2.2-rc.1)) |

eCPM and ARPDAU come from AdMob earnings, not from BigQuery: ARPDAU = AdMob
estimated earnings / Firebase active users for the same date range and platform.
Reconcile by identical date range, timezone, currency, app and ad unit; AdMob
estimated earnings are not the final payout. Diagnostic banner load counts do
not yield AdMob fill rate because SDK refresh requests are not observed by the
app; use AdMob reports/API for true request/match/show-rate metrics.

Experiment minimums in the draft (14 days/1000 assigned users per variant) are
initial planning thresholds, not a statistical power guarantee. Define the
minimum detectable effect and size using measured baseline variance. Analyze
all assigned active users; do not compare only users who saw ads. Firebase's
estimated-revenue objective is not the custom ARPDAU ratio. Retention/crash
guardrails and rollback take precedence over a revenue improvement.

## WebApp ads (#3277)

The WebApp (`app.todayweather.ai`) is planned to carry Google AdSense in-feed ads; the contract is the [spec](../../specs/issue-3277.md) and [plan](../../plans/issue-3277.md). AdMob does not serve websites, so the web uses AdSense for Content with the Google account that owns AdMob. The AdSense site is the root domain `todayweather.ai`; it covers the `app.` subdomain.

### Seller declaration (`ads.txt`)

`https://todayweather.ai/ads.txt` holds one line:

```text
google.com, pub-<publisher ID>, DIRECT, f08c47fec0942fa0
```

The publisher ID is the `pub-` form the AdSense console shows (the client build uses the `ca-pub-` form of the same digits). AdSense's snippet for the site is identical to the `/app-ads.txt` line, so the two files hold the same text. `/ads.txt` is a root object of the landing bucket next to `/app-ads.txt` and a protected path of the [landing distribution](../../specs/landing.md): landing releases never emit, rewrite or delete it.

Published on 2026-12-02 for the AdSense ownership check (#3277, owner operation O1). This records the first publication, as steps with the check each one needs; the operator reads each result and stops at the first one that differs. Replacing the file later is a different operation and is not described here.

1. Take the line from the AdSense console (Sites › `todayweather.ai` › Ads.txt snippet) into a file outside the repository. Check: it reads `google.com, pub-` followed by 16 digits, `, DIRECT, f08c47fec0942fa0`.
2. Note the live `/app-ads.txt`: `curl -sS -D - https://todayweather.ai/app-ads.txt`. Check: `HTTP/2 200`; note its `etag` and `x-amz-version-id`.
3. Confirm the key is free: `aws s3api head-object --bucket "$LANDING_BUCKET" --key ads.txt`. Check: the error is `Not Found` (404). Any other result, including an access error, stops the procedure.
4. Create the object: `aws s3api put-object --bucket "$LANDING_BUCKET" --key ads.txt --body <file> --content-type 'text/plain; charset=utf-8' --cache-control 'public, max-age=300' --server-side-encryption AES256 --if-none-match '*'`. Check: the command succeeds and prints a `VersionId`; record it. `--if-none-match '*'` refuses to replace an existing object.
5. Read it back through the CDN: `curl -sS -D - https://todayweather.ai/ads.txt`. Check: `HTTP/2 200`, `content-type: text/plain; charset=utf-8`, `cache-control: public, max-age=300`, `x-amz-version-id` equal to the one recorded in step 4, and the body equal to the line of step 1.
6. Read `/app-ads.txt` and `/` again. Check: `/app-ads.txt` returns 200 with the `etag` and `x-amz-version-id` of step 2; `/` returns 200.
7. In AdSense, verify ownership with "Ads.txt snippet" and request the review. Check: the site list shows the ads.txt status "Authorized" and the site "Getting ready" until Google answers.

On 2026-12-02 every check passed.

`$LANDING_BUCKET` is the operator-verified `$LANDING_BUCKET` of the [landing plan](../../plans/landing.md); its name and the AWS profile stay outside the repository. To undo the publication, delete that object version and invalidate `/ads.txt`; the AdSense site can be removed in the console.

### State

| Step | State |
| --- | --- |
| AdSense account | Reactivated on 2026-12-02 after acceptance of the current AdSense Online Terms (approved by AK) |
| Site `todayweather.ai` | Ownership verified by `ads.txt`; review requested 2026-12-02; answered 2026-12-12: "Needs attention: low value content" ([#3277](https://github.com/WizardFactory/TodayWeather/issues/3277)); content work and then a re-review are chosen in response ([#3452](https://github.com/WizardFactory/TodayWeather/issues/3452)) |
| Ad units, Auto ads off, Privacy & messaging | After approval (plan O2) |
| WebApp ad code | WA-0 to WA-7 are merged. The switch, [`web/ads-release.json`](../../web/ads-release.json), is `false`, so the builds for release have no ads. This says nothing about the deployed version |

Turning WebApp ads on or off and the production checks are described in [WebApp advertising release](#webapp-advertising-release).

### Search and visit measurement (#3452)

The baseline covers the 28 KST days that end the day before OP-5 enables the hourly schedule ([#3452 plan](../../plans/issue-3452.md)). The coordinator collects it before OP-5, with AK's approval, and reads it again for the SC-8 readiness record (see the [spec](../../specs/issue-3452.md)). If the schedule is enabled on a later KST day than planned, the coordinator checks the recorded bounds against the actual enablement date. The two distributions are `todayweather.ai` and `app.todayweather.ai`. Figures, account identifiers, console captures and the text of Google's answers stay in the private GTM workspace. A source with no data for a day or period is recorded as having none, not as zero.

| Figure | Source | Where it is read | Host split |
| --- | --- | --- | --- |
| Indexed pages, Google | Google Search Console, domain property `todayweather.ai` | Indexing › Pages, "Indexed": the domain total, with its as-of date. Exported example URLs are samples, not totals | Per-host totals only from host-scoped URL-prefix properties, if they exist; otherwise recorded as unavailable |
| Indexed pages, Naver | Naver Search Advisor, registered site `https://todayweather.ai` | The site diagnostics indexed count, with its report date | Attributed to `todayweather.ai`; `app.todayweather.ai` is unavailable unless registered separately |
| Impressions and clicks, Google | Google Search Console | Performance › Search results, 28 days | Filter Page by URL prefix: `https://todayweather.ai/` and `https://app.todayweather.ai/` |
| Impressions and clicks, Naver | Naver Search Advisor | The content impressions and clicks report: sum the daily values for the baseline days if it shows them; otherwise record the window actually covered and mark the exact-period total unavailable | Attributed to `todayweather.ai`; `app.todayweather.ai` is unavailable unless registered separately |
| Daily visits | CloudFront access logs (standard logging v2) of each distribution | Aggregate of the log files | By host header |

Search Console daily dates are Pacific Time and arrive with a delay. Record the actual PT date bounds read and mark dates not yet published; an exact KST-window figure is unavailable from this source.

A visit is one distinct pair of client address and user agent per KST day, among GET requests with status 200 and an HTML content type, excluding user agents that contain `bot`, `crawl`, `spider` or `slurp` (case-insensitive). The log `date` and `time` fields are UTC; convert them to KST (UTC+9) before grouping by host header and day. Record the extraction time with the counts. Log delivery is best effort and can lag by up to 24 hours, so recent days are labelled as based on the logs available at that time; the date bounds stay fixed.

Access logging was enabled for both distributions on 2026-12-15 at 16:19 KST, so that day is partial and is labelled as such. The logs are kept in a private bucket for 90 days and hold 11 fields: date, time, client address, country, method, host header, path, status, content type, edge result and user agent. No query string, cookie or referrer is kept. Earlier days have no log data. The bucket name, account and delivery identifiers are in the operator's private record, not here. Only aggregates leave the bucket.

### Readiness record for the re-review (#3460)

This record is filled in after the launch, in two separate changes. Until then every date and result is empty. OP-1 and OP-2 were approved on 2026-12-13, and their submission status still has to be read again. The [launch checklist](landing-deploy.md#11-launch-checklist) has the steps.

- An empty entry stays open. Rehearsals, local builds and test data are no evidence for it.
- Write one short line for each result. Counts, console captures, account details and the full text of Google's answer stay in the private GTM workspace. Raw weather answers aren't kept at all.

**First change, before the request.** Write it within two weeks after the 14 days end, because AWS keeps the history of an alarm for 30 days. Every entry has to be met. AK decides on two things only:

- whether to go on without server text in Spanish, Portuguese and French
- how to judge alarms that went off in the 14 days and are closed, and manual restores. They don't block by themselves

Nothing else can be waived here. An alarm that is still open blocks the request.

| Item | What has to be shown, and where to read it | Step | Date | Result |
| --- | --- | --- | --- | --- |
| Baseline | The KST and PT dates for each host, and every source without data ([measurement](#search-and-visit-measurement-3452)). Also the first publication: the earliest known write of a generated page and, separately, the first time that a page was seen in public. Partial and failed builds count. Name the KST and PT days of each period from then on. A day without complete proof is possible or unknown, and a missing run summary never means none. The periods stay as they are | SC-1, OP-5 | | |
| Credits and permissions | The decisions of [the rights table](landing-deploy.md#111-weather-rights-and-kept-copies), and the credit and notices on a Korean and an overseas page | OP-API, OP-5 | | |
| Storage deadlines | "Not stored", or the limit, deadline and evidence of every copy, by source | OP-API | | |
| Public addresses | `npm run check:site-live` passes on the day of the record. Every sitemap address answers `200` with its content, all 62 cities are under six hours, and no page has an ad script | OP-5, OP-6 | | |
| Data times | The pages over 90 minutes that the same run lists | OP-5 | | |
| No open alarm | Neither alarm is open on the day of the record | OP-5 | | |
| Pages without JavaScript | From `/` to a Korean city and to a guide within three links, and from the WebApp to the Korean city index | OP-6, OP-7 | | |
| 24 runs and protected files | 24 scheduled builds in a row succeeded, a check after them found all 62 cities at most 90 minutes old, and the two [lists](landing-deploy.md#112-protected-files-over-24-runs) are equal | OP-5, OP-6 | | |
| Three different days | The three dates on which a live check found all 62 cities at most 90 minutes old | OP-5 | | |
| Alarms in the 14 days | Every time one of the two alarms went off, with date and cause | OP-5 | | |
| Builds in the 14 days | Builds per day, failed builds, and gaps of more than three hours between successful builds. The cause of each failure comes from its log and run summary. It is a stale or missing city page only when they show that, and unknown when neither is available | OP-5 | | |
| Manual restores | The date and keys of each restore in the 14 days, or none | OP-5 | | |
| Languages | The server text of the `es`, `pt` and `fr` city pages is in their language ([#2612](https://github.com/WizardFactory/TodayWeather/issues/2612)), or AK's decision | OP-5 | | |
| Indexing | Search Console shows city and guide pages as indexed. No counts here | OP-1 | | |
| AdSense policy center | It shows no other issue | SC-8 | | |
| User manual | The [captures](#captures-for-the-user-manual) and the PDF, read page by page | SC-8 | | |

**Second change, after Google's answer.** These entries are no condition for the first change.

| Later item | What to record | Step | Date | Result |
| --- | --- | --- | --- | --- |
| AK's approval | The decision to send the request, made after the first change is merged | OP-8 | | |
| Review request | The time of the request, and that the site list then showed "Getting ready" | OP-8 | | |
| Google's answer | One line. Check the status once a day until it arrives | OP-8 | | |

The second change also puts the dated answer into the site's row under [State](#state), and #3277 gets a comment with it. An approval opens O2 and O3 of the [owner operations for ads](../../plans/issue-3277.md#owner-operations-ak). After a refusal, record the reason that Google states and what changed since the first review.

Four of the periods answer different questions. They may overlap, but none replaces another.

| Window | What it shows | What it doesn't show |
| --- | --- | --- |
| The 28 KST days before the schedule is enabled | Search and visits before the hourly schedule | Anything about the job. Generated pages can already be public on its last days |
| 24 scheduled builds in a row, without a manual release | The job runs without a person and leaves the protected files alone | How old the pages are on other days |
| Three different days with all 62 cities at most 90 minutes old | The pages reach the target for their age | What happened between the three checks |
| The 14 days after the schedule is enabled | How the job ran, from its alarms and builds | The age of each page in that time, and what a manual restore published |

#### Captures for the user manual

These belong to the later SC-8 change, after OP-6. Take them from the public pages, at phone and desktop width, not from a preview or a fixture. They show no console, account or private data.

| Scenario of the [plan](../../plans/issue-3452.md#user-scenarios) | Pages to capture |
| --- | --- |
| S1 | `/`, the Korean city index, Seoul, the guide index and one guide, without JavaScript |
| S2 | Tokyo with its temperature, the comparison with yesterday when there is one, and its data time, then the WebApp opened from its link |
| S3 | The fine-dust guide in Spanish, the same guide in Portuguese, then help |
| S5 | `/en/weather/nowhere/` with the not-found page |

Add the steps to `docs/user/landing/manual.json` and the images to its `screenshots/` folder, render `manual.pdf` again and read it page by page.

## AdMob eligibility recovery (#2871)

The [2026-11-07 evidence](../evidence/tasks/issue-2871/README.md) records the fixed client
defects: an endless location spinner after a permission denial, and an Android first
session without an Ads SDK start. It also records the unchanged configuration (iOS
`npa=1`, Android `AD_ID`). The developer website and `app-ads.txt` are in the
[store runbook](cordova-store-release.md#developer-website-and-app-adstxt). Do not
claim restoration until each AK step below is recorded in #2871:

1. No further Cordova release carries these fixes: AK decided on 2026-11-26 that no Cordova build is released on any store (2026-11-26).
   Installed builds keep the behaviour they shipped with, and users move to the native
   apps. Older builds keep both defects. iOS 1.0.10 (GMA 7.49.0 per the #2871 AdMob report) stays on a deprecated SDK until users update.
2. Confirm app-ads.txt authorization for both apps in AdMob.
3. In the AdMob Policy center, request a review for each weather app's "Site Behavior:
   Navigation" restriction for the apps as published now (native 2.0.x)
   ([AdMob help](https://support.google.com/admob/answer/10448709)). Record the
   request date and the outcome. A pending or rejected review keeps #2871 open.
4. Report before/after cohorts with an explicit date range and timezone, app version,
   GMA SDK, ad unit, country and consent mode. Keep match rate (matched/requests)
   separate from show rate (impressions/matched). Put policy and authorization status
   in their own columns, not in client metrics. `ad_load_error` codes from consenting
   Analytics users show the client-side no-fill/network mix; they are not fill rate.

## iOS App Tracking Transparency measurement (#2945)

The app asks for ATT through UMP from the release that contains #2945. Report its effect with two sources and keep
them in separate tables.

1. **AdMob report (authoritative for requests, match rate, show rate and eCPM).** Filter platform iOS and the weather
   app. Dimensions: date, app version (`APP_VERSION_NAME`) and serving restriction (`SERVING_RESTRICTION`). Metrics: ad
   requests, matched requests, match rate, show rate, impressions and impression RPM (eCPM), as defined by the
   [AdMob report API](https://developers.google.com/admob/api/reference/rest/v1/accounts.networkReport/generate).
   AdMob has no ATT status dimension, and serving restriction is not ATT status. Personalized rows come only from
   users who allowed tracking. Non-personalized rows mix every other ATT status with users who allowed tracking but
   whose stored consent does not permit personalization (where GDPR applies). The personalized share is therefore a
   lower bound of the ATT allow rate; take the status mix from the Analytics query below. Keep match rate
   (matched/requests) and show rate (impressions/matched) in separate columns.
2. **Analytics query (ATT status detail).** [ios-att-monetization.sql](../../client/analytics/ios-att-monetization.sql)
   groups iOS active and reporting installations, initial banner requests, load failures, `ad_lifecycle` impressions per
   format and impressions per reporting installation by date, app version and the `att_status` user property. It covers only
   installations with Analytics collection on (an opt-in, or the native apps' region default since #2660), so use it
   for the status mix and per-status impressions, not for totals.
   It cannot give revenue, eCPM, match rate or show rate (see [measurement sources](#measurement-sources)).

Before/after comparison: use the last full 14 days of the previous iOS version and the first full 14 days after the ATT
release reaches most active users, same weekdays, same countries, same ad unit. State the date range and timezone, app
versions, GMA SDK version and the consent-message state (IDFA message published or not). Report the share of
personalized requests next to match rate and eCPM, and do not label it as the ATT allow rate. The device console line
`{"component":"admob","operation":"request_policy",...}` shows the status and request mode of one installation.

## Verification commands and remaining gates

```sh
npm --prefix client run test:monetization
node --test client/test/payment-removal.test.cjs client/test/provider-notice.test.cjs
```

Unit/VM checks do not establish native build compatibility, console account
linkage, BigQuery query execution, physical-device receipt or production
experiment assignment. Keep #2654 open until those acceptance gates have real
evidence. Console setup and privacy disclosures are prerequisites for release.

Local verification performed: scoped JS regressions, existing Ionic/Angular
browser smoke with external requests blocked, and an isolated Android debug APK
build and iOS simulator build including the config module. The advertising diagram passed all nine
artifact checks and automated browser containment/theme checks; light/dark
large screenshots were reviewed. No Android physical device was attached.
The console's Android/iOS AdMob Firebase link controls reported insufficient
Firebase permission despite the active user being a Firebase owner and GA4
Administrator. The cause was a Chrome profile mismatch: the inspected AdMob
profile had the Manager role. The separate existing Administrator profile has
the Users tab and enabled Firebase linking controls. The user completed the
final connection clicks for both reviewed TodayWeather apps in the existing
Firebase project. The Administrator console's refreshed list confirmed both
Android and iOS **linked**. The iOS success notice states that AdMob user metrics may take up to 48 hours to
appear. No live event or revenue receipt is implied. No user roles were changed.

AdMob account impression-level ad revenue was enabled and the console reported
that revenue data is being reported. App-specific Firebase links are now
confirmed in the console; eligible event/value receipt remains an end-to-end
verification gate.
Remote Config version 1 contains the published default `true`/`0` pair. The
console also contains an **unpublished** Android version >=1.1.0 experiment draft
with 10% exposure, 0-vs-30-second variants, `ad_policy_exposure` activation,
estimated-ad-revenue objective and 4–7-day retention/crash-free-user secondary
metrics. D1 guardrails are evaluated separately through the cohort query.
The draft must not be published/started until native assignment and monetary
collection are verified; iOS experimentation follows the Android pilot.
No production experiment has been activated. Real revenue/export table checks require actual
eligible traffic after app linkage and release.

**`ad_policy_exposure` differs by build (#3259, #3261).** [`client/analytics/banner-experiment.json`](../../client/analytics/banner-experiment.json)
uses it as the activation event as the Cordova app and the native builds before #3259 (Android) and #3261 (iOS) log it:
once per app open, when the anchored banner has loaded while the policy applies, which happens during
`tw_banner_delay_seconds` because those builds preload the banner. Native Android builds with #3259 and iOS builds with
#3261 request the banner only into its reserved strip after the delay, so the event is logged once the delay has ended and that load has succeeded. A user who leaves before the delay
ends (30 s in the `delay30` variant), or whose banner gets no fill, is not activated in those builds, while the same user
is activated in the `baseline` (0 s) variant as soon as a banner loads. Evaluate the delay within one build range and with every
assigned user of that range as the denominator (revenue and retention per assigned user, whether or not the user was
activated): even within builds with #3259 a user who leaves after 10 s can be activated in `baseline` (0 s) and not in
`delay30`, so comparing activated users only biases the result. Do not pool activation counts across the two
definitions. The
JSON file is unchanged (`client/` stays as released).

Official sources: [Analytics collection settings](https://firebase.google.com/docs/analytics/configure-data-collection),
[Remote Config A/B setup](https://firebase.google.com/docs/ab-testing/abtest-config),
[GA4 export schema](https://support.google.com/analytics/answer/7029846),
[config plugin](https://github.com/dpa99c/cordova-plugin-firebasex-config).

## Files changed for #2654

Existing release, provider-notice, README and signing work was preserved.

| Files | Change |
| --- | --- |
| [workflow](../../.github/workflows/client-offline.yml), [monetization tests](../../client/test/monetization.test.cjs), [payment regression harness](../../client/test/payment-removal.test.cjs) | Run the new scoped suite; provide the new dependency in the existing harness. |
| [package](../../client/package.json), [lock](../../client/package-lock.json), [Cordova config](../../client/config.xml) | Pin Config 2.0.2, add test command/plugin variables, disable native duplicate screen reporting. |
| [index](../../client/www/index.html), [app](../../client/www/js/app.js) | Register/load the new Angular module. |
| [Monetization](../../client/www/js/service.monetization.js), [Util](../../client/www/js/service.util.js), [Firebase facade](../../client/www/js/service.firebase.js) | Whitelist events, preserve native collection/consent enforcement, remove raw-label forwarding to retired UA/Fabric. |
| [TwAds](../../client/www/js/service.twads.js), [emi adapter](../../client/www/js/service.admobemi.js) | Apply bounded cached banner policy and record diagnostic lifecycle without manual revenue. |
| [weather request](../../client/www/js/service.weatherutil.js), [tab controller](../../client/www/js/controller.tabctrl.js), [WeatherInfo](../../client/www/js/service.weatherinfo.js) | Count common HTTP outcomes, parsed tab results and real saved-city changes without location labels. |
| [events](../../client/analytics/events.md), [defaults](../../client/analytics/remote-config-defaults.json), [experiment](../../client/analytics/banner-experiment.json), [daily SQL](../../client/analytics/daily-monetization.sql), [retention SQL](../../client/analytics/retention.sql) | Versioned measurement/operations assets and query templates. |
| [this runbook](monetization.md), [mobile architecture](../architecture/mobile-api.md), [diagram JSON](../architecture/diagrams/cordova-advertising.sequence.json), [generated HTML](../architecture/diagrams/cordova-advertising.html) | Explain contracts, console observations, checks and remaining gates; regenerate through Archify. |

Local-only records: `.planning/.active_plan` and `task_plan.md`, `findings.md`,
`progress.md` in `.planning/2026-10-01-2654-monetization-implementation/`.
Ignored verification artifacts remain in `reports/verification/client/monetization/`
and Archify sidecars; isolated native build inputs/output are under the task's
temporary directory. They are not prerequisites for maintained document links.

## Usage analytics on by default (2026-11-24, #2660)

AK decided on 2026-11-24 to turn usage analytics on by default in the native apps, with these rules (cross-platform contract: `specs/analytics-default-on.md`, added by PR #3178):

- Outside the EEA, the United Kingdom and Switzerland, a device without a stored choice collects by default. In those regions, and when the device region is unknown, collection still needs the user's consent.
- A stored choice wins: an earlier decline or withdrawal stays off. Applying the default writes no choice.
- Analytics storage is granted only while collecting; ad storage, ad user data and ad personalization stay denied.
- The menu row is "이용 통계" / "Usage analytics" / "利用状況分析" with on/off status.
- AK, 2026-11-24: EU territories with their own ISO codes (GF, GP, MQ, RE, YT, MF, AX) count as EEA. A decline kept only in Cordova WebView storage, or a withdrawal made in a Cordova fallback build, is not carried over: those users get the region default, with no new consent prompt. The opt-in consent popup is shown in every app language (no English fallback).
- AK approved the privacy, terms and support wording on 2026-11-24 (#3188). Publish the pages together with the first app release that has this behavior, not before.
- A withdrawal that cannot be saved keeps collection off for that session and shows the save-failed notice; if it still cannot be persisted, the region default can apply at the next start (accepted residual).

The privacy, terms and support pages state the same rules. Before a release with this behavior ships: publish the updated pages, update the Play Data safety answers (analytics data is collected by default outside the opt-in regions, with an opt-out) and re-check the App Store privacy answers. The section below records the earlier opt-in behavior, which still applies in the opt-in regions.

## Optional Analytics choice (2026-10-01, #2660)

Usage analytics now starts off in native defaults and the JavaScript gate. The app settings menu persists an explicit consent choice and offers withdrawal; earlier unconsented screen/events are not replayed on a new grant. Analytics storage can be granted while ad storage, ad-user-data and ad-personalization remain denied. UMP continues to gate ads separately; turning Analytics off does not turn Ads/Crashlytics/FCM/Remote Config off. Event metrics and automatic ad revenue are available only where consent/SDK configuration actually permits measurement. Preserve this boundary in any experiment; Remote Config cannot enable analytics consent. See [privacy review](store-privacy-review.md) and [retention/deletion](store-data-retention.md).

### Consent write failure and restart behavior (PR #2662)

Analytics grants originate from the settings choice. The compatibility opt-out
facade only withdraws. Native collection/consent writes are serialized, including
failure compensation; the latest pending choice runs after the active callback.
A delayed grant cannot race a newer denial. Grant failures attempt collection off
and all consent modes denied, then report failure without raw SDK errors.

WebView persistence is read back; write failures attempt removal of a stale grant.
Startup restores a stored grant only if the native persisted collection flag is
also true (Android returns 1). False, absent or failed native reads require fresh
explicit consent. The installed FirebaseX 2.0.2 setters persist this flag before
acknowledging, so a successful native withdrawal protects restart even if WebView
writes and removal fail. If both persistence mechanisms fail, durable withdrawal
is unverified and settings asks the user to retry. No historical data deletion is
implied. Tests assert native state across restart, deferred consent/enable ordering,
failed grants, latest-choice behavior and settings grant/refusal/dismissal.

Android source defaults remain the pinned plugin variables; repeating plugin
manifest entries is unnecessary. Final merged manifest and signed-device/upgrade
network checks remain required release evidence, independently of these JS tests.


## WebApp advertising release

The WebApp uses six AdSense in-feed units: light and dark variants for weather,
air and saved places. The operator creates them after site approval, leaves
Auto ads off and publishes the European and US state messages. See the
[#3277 unit contract](../../specs/issue-3277.md) and
[owner operations](../../plans/issue-3277.md#owner-operations-ak).

Store the publisher in `VITE_ADSENSE_CLIENT` and the unit map in
`VITE_ADSENSE_UNITS`. See the [build-value shape](../architecture/web-client.md#advertising).
Record the private inputs using the [snapshot procedure](private-inputs.md).
Get approval for the Korean, English and Japanese policy sections and verify
their public URLs before enabling the ads build. Both variables are read by a
master-push build only after a reviewed change to `web/ads-release.json`.

Follow the [static ads release runbook](../../infra/web/static/README.md#ads-release)
for header transitions, candidate identity and rollback. After upload,
invalidation and commit-pinned live smoke, record the
[C7 and CP-7 production results](../../specs/issue-3277.md#verification):

- In a clean browser profile for each applicable region, observe the required
  European message. Check the network log for zero ad requests before answering.
  After refusal, verify limited or non-personalized requests. After consent,
  verify an ad can fill. Withdraw via the Settings choice and verify the next
  page's request mode is limited or non-personalized. Use Google's US state
  link in a separate applicable region and verify the resulting request mode.
- Check all three placements in light and dark themes without clicking ads.
  Record any CSP error and the impressions by unit.
- Preserve the network log across document loads. From an eligible ad page,
  exercise transitions to the `/loc` preview, an unsaved `/weather/p_…` route
  and `/settings?x=1`, including returning to those documents with Back.
  Test addresses produced by the app, links and redirects. Verify that slot
  ad requests occur only at allowed placement addresses and that the browser
  makes zero ad-network requests while an address fails the clean-address
  check. Inspect the addresses attached to allowed ad requests for precise
  coordinates. On clean Settings, pressing Ad privacy choices can load Google's
  script and must send zero slot ad requests. Use synthetic locations for these
  checks.

An unclassified request, a CSP error or location disclosure fails the
release qualification.
