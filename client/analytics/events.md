# TodayWeather measurement contract v1

Cordova uses the allowlist in `service.monetization.js`. Native iOS and Android
use their own `AnalyticsSchema` allowlists. Custom events carry
`measurement_version=1` and `traffic_type=development|production|internal`. Development
means debug mode or Google test-ad-unit configuration. Firebase native automatic
events do not carry these custom fields; exclude developer installations/builds
in downstream queries, not just individual custom events. The native 2.x apps
also send `internal` (#3228): a Release build installed by the team's sideload
paths (Android: no installer, the shell or a package installer; other stores and
device transfer stay `production`), or carrying a provisioning profile or
TestFlight's receipt (iOS). The Cordova builds send `development` or `production` only. The
queries also exclude installations that ran a version before its release
([team installations](../../docs/operations/monetization.md#team-installations-3228)).

| Event | Producer | Parameters | Meaning |
| --- | --- | --- | --- |
| `screen_view` | Ionic state change via `Util.ga.trackView` | `screen_name` fixed route, `screen_class=Cordova` | Consecutive same-route calls deduplicated; returning counts again. Native Activity/ViewController automatic reporting disabled. |
| `weather_fetch` | `WeatherUtil.getWeatherByGeoInfo` | `outcome=success|network_error|invalid_input`, `duration_ms` | One logical request result, after existing retries. Success is HTTP completion, not parser correctness. Startup/search/tab consumers share it. |
| `weather_load` | Tab `updateWeatherData` | `outcome=success|network_error|invalid_response`, `duration_ms` | Tab parse/application result; local input errors are invalid_response, HTTP rejections are network_error. Not a second request counter. |
| `weather_display` | Native iOS and Android Hourly/Daily presentation | No event-specific fields | Usable selected weather presented in an active, uncovered window while collection is enabled. A visible cached result or a successful retry qualifies. A continuous presentation emits at most once. A distinct visible visit may emit again. |
| `favorite_change` | `WeatherInfo.addCity/removeCity` after persistence invocation | `action=add|remove` | New saved city or removal. Current-position initialization is excluded. Does not certify async persistence completion. |
| `location_permission` | Existing diagnostic authorization check | `outcome=granted|denied|unknown` | Authorization observation, not a count of permission dialogs. No provider/location payload. |
| `ad_lifecycle` | AdMob emi adapter; the native 2.x apps' ad code | `action=request|loaded|failed|impression|show|hide|consent_failed`, `ad_format=banner`. Native apps also: `native` and `interstitial` from Android 2.0.0 to before #3262 and from iOS #3059 to before #3263 (iOS 2.1.0 and earlier); Android builds with #3262 and iOS builds with #3263 (2.2.0 on both) no longer send them and their schemas drop them. `app_open`, with `action=show_failed`, from Android #3258 and iOS #3260 (no iOS release before 2.2.0 carries it). `consent_failed` carries `ad_format=banner` on Android and `ad_format=consent` (allowed with `consent_failed` only) on iOS. Queries keep every value: older builds still send theirs | Diagnostic lifecycle, never revenue. `impression` is logged from the SDK impression callback and is the impression count in the BigQuery queries; their rates divide by reporting installations: active installations (`is_active_user`) that sent at least one event carrying `measurement_version` that day. Installations with automatic events only, such as Cordova builds before 1.1, are active but can never report `ad_lifecycle`, so counting them would understate impressions per installation. SDK refresh may create more loaded/impression events than app load requests. |
| `ad_load_error` | AdMob emi adapter; the native 2.x apps' load failures | `ad_format=banner` (Cordova). Android 2.0.0 to before #3258 and iOS before #3260: `banner`, `native`, `interstitial`; Android from #3258 to before #3262 and iOS from #3260 to before #3263: also `app_open`; Android from #3262 and iOS from #3263 (2.2.0): `banner`, `app_open`. `error_code` integer 0..999 | The Google Mobile Ads error code only (for example no fill or network). Native messages, response IDs and ad unit IDs are dropped. Failures without a numeric code still count as `ad_lifecycle action=failed`. Every failure also writes a structured console line with the code, independent of Analytics consent. |
| `ad_policy_exposure` | TwAds first eligible display opportunity | `delay_seconds` integer 0..120 | Once per WebView lifetime after bounded config completion; before the delay expires if eligible. Describes retained/fetched local policy. Native Firebase A/B membership is authoritative. |
| `ad_impression` | Firebase/AdMob SDK automatic integration | Ad platform/source/unit; no value or currency with the default integration | App code must not log this event. GA4 does not export it to BigQuery; use it in DebugView to confirm AdMob linkage only. Revenue and eCPM come from the AdMob report by platform and ad format ([measurement sources](../../docs/operations/monetization.md#measurement-sources)). |

User property `att_status` (iOS, #2945): `authorized|denied|restricted|not_determined|unavailable`, the App Tracking
Transparency status read after the consent flow. It is set through `Monetization.setAdTrackingStatus` only while
Analytics collection is enabled, and again after a later opt-in. It carries no identifier. Exported events, including
`ad_lifecycle`, carry it, so [ios-att-monetization.sql](ios-att-monetization.sql) can split impressions by status.

Durations are integer milliseconds in 0..600000. Unknown parameters, event names,
enum values and invalid durations are rejected/dropped. No precise coordinates,
address/city labels, raw errors, URLs, tokens, device UUIDs or user IDs are sent
by the custom bridge. Legacy UA/Fabric arbitrary-label methods remain inert.

Analytics availability does not gate weather or ads. The bridge retains only the
latest fixed screen name until platform readiness and drops other pre-ready
events. Native Firebase SDK collection/consent owns actual delivery, including
persisted opt-outs. The FirebaseX query API reads unset wrapper preferences as
false even when native collection defaults are on; it is not used as a second
collection gate and collection is never forced on during initialization.
`Monetization.setCollectionEnabled(false)` (also
`Util.ga.setOptOut(true)`) stops custom emissions immediately; native persistence
is applied through the SDK, including an explicit request made before SDK readiness.
An asynchronous opt-in replays only the latest allowlisted screen after its matching
SDK callback succeeds; stale callbacks cannot reopen the JS gate. No ad-consent result is treated as an Analytics grant.

Firebase native event collection and Crashlytics collection settings are still
the existing build defaults. This change does not add a consent UI or infer a
new consent policy. Review the applicable collection settings/disclosures before
release; SDK presence is not privacy validation.


## Native first-session weather display (#3542)

The rate is **linked-displayed / eligible installations**, with eligible
installations equal to linked-displayed plus linked-missing. Missing means no
observed signal. An empty denominator yields an undefined rate. The apps record
a local SDK handoff after a qualifying presentation. Delivery and export
coverage depend on the SDK. Occlusion is scoped to the app's own covering pages,
dialogs and observable window state. Android observes App Open presentation,
window focus and the resumed lifecycle. A third-party consent form that changes
neither focus nor lifecycle can escape detection. On iOS an unsent visit waits
for a presented controller to close while the forecast remains eligible. The
event does not measure attention.

Current-position weather requires a matching live location after response
normalization. Without live proof Android can match an existing cache request
key. iOS cannot establish the location from its disk snapshot alone. Unproven
entries may render as usual without generating the signal.

Use a pinned GA4 daily export snapshot, a reporting period in Asia/Seoul, and
an explicit platform/version allowlist verified for public builds with
`weather_display`. No public build is presumed to contain the event.
Map `app_info.id`, `platform`, `stream_id` and `user_pseudo_id` to the
installation key K. Use only `net.wizardfactory.todayweather` and `ANDROID`
or `IOS`. Read `event_name`, `event_timestamp` (microseconds), `event_date`
and `app_info.version`. Extract named values from repeated `event_params`
using the GA4 integer, string, float and double fields. Preserve repeated
values for conflict detection. Booleans in the offline fixture represent
normalized facts. Keep installation and session keys inside the calculation.

1. Pin local as-of date A. Require gap-free daily coverage from export start
   through A−4 inclusive and withhold a truncated snapshot. Exclude intraday
   tables. Build the installation-wide team exclusion over **all** daily
   tables in the pinned snapshot, including newer dates and dates outside the
   cohort. Reuse [retention.sql](retention.sql)'s `excluded` and
   `release_dates` conventions for internal/development, debug and prerelease
   traffic. Only mature tables through A−4 supply anchors and session activity.
2. Select the earliest automatic `first_open` for each K before applying the
   cohort period or public-build filter. Count missing-key opens separately.
   Collapse equal facts. Conflicting eligibility facts at the earliest timestamp
   are ambiguous. A later open cannot replace an excluded anchor.
3. On the anchor, interpret `update_with_analytics` and
   `updated_with_analytics` as one optional flag, with 0/false and 1/true as
   the accepted values. Conflicting or malformed aliases/repeats are ambiguous.
   A positive update, positive nonnegative-integer `previous_first_open_count`,
   or nonzero code/nonempty `reset_analytics_cause` excludes the installation.
   Literal reset strings such as `missing` and `malformed` are nonempty causes.
   Collapse identical causes and treat conflicting values or types in repeated
   parameters or tied earliest opens as ambiguous.
   Missing optional markers mean unknown coverage. Report their counts and
   independent exclusion reasons. Available fields may not identify all
   upgrades, resets, reinstalls or previous use.
4. Link a positive integer `ga_session_id` on the anchor. If absent, use only
   one independent `session_start` under K with a positive ID,
   `ga_session_number=1` and the same exact timestamp. On either path, check
   every start at the anchor microsecond. Distinct positive IDs, a number
   above 1 or malformed session fields make the link ambiguous, even if the
   competing start lacks an ID or a number. Without a qualifying ID or
   contradiction, count the installation as unlinked. An earlier start with
   the linked ID and number 1 is consistent. An earlier `session_start` with a
   different ID or a higher number indicates prior use. Missing `session_start`
   rows can hide prior use or a competing start at the anchor. An earlier or
   simultaneous `screen_view` on another ID with a number above 1 establishes
   neither. A later independent session can have a number above 1 or no number.
   Across all events, another ID claiming number 1 or a contradictory number
   for the linked ID is ambiguous. A display never establishes linkage.
   Apply the same exclusions with and without a display.
5. Require at least the full calendar day after the cohort date and strictly
   more than 30 minutes between last linked activity and the exclusive cutoff
   (midnight after A−4). Apply both requirements with or without a display.
   Report incomplete sessions separately. Check for `weather_display` at or
   after the anchor within the same K and ID, across midnight. Count presence
   once, and put a later-session-only display in linked-missing.
6. Among eligible installations only, count `deferred_analytics_collection`
   once per anchor as positive, negative, missing or malformed (including
   conflicting repeats or ties). The four counts sum to the denominator.
   Deferred is a diagnostic and cannot exclude or rescue an installation.
   Collection can begin after startup, so the first observable session may
   be later than the first physical launch.

The offline fixture runs with `node --test client/test/monetization.test.cjs`.
On each platform, two closed, linked deferred-positive installations with one
display give 1/2. An additional deferred-positive installation with independent
prior-open evidence stays excluded. Reports include the numerator, denominator,
mutually exclusive outcome counts and separate diagnostic counts.
