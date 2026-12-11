# TodayWeather 1.1.0 privacy review

This is a release review, not a published declaration. The original review inspected the Cordova release workspace on 2026-10-01. Source reconciliation on 2026-10-03 used committed revision `e0b126c8f5c0872ae03c4e82f1d381feac3cbf52`, including the #2654 measurement integration and the three-language terms/privacy/support drafts. This revision is not a signed final release candidate. TodayAir, the PWA and older store binaries are outside this candidate's scope. AK confirmed operator/contact and optional consent choices on 2026-10-01. Retention enforcement, international-processing details and final device/network evidence remain release gates before submitting answers. Use the [release evidence map](store-policy-evidence.md) to match policy sections, code and unresolved store answers.

The [privacy draft](../../client/fastlane/privacy/privacy.html) and [support draft](../../client/fastlane/privacy/support.html) assume a TodayWeather-specific document. Their visible review notices prevent treating these review pages as approved store policy documents. They have no scripts, analytics, embedded credentials or form submission. AK selected the existing todayweather.ai landing S3/CloudFront; [privacy](https://todayweather.ai/mobile/privacy.html) and [support](https://todayweather.ai/mobile/support.html) were uploaded as public review drafts on 2026-10-01. HTTPS bodies matched source hashes and browser navigation rendered correctly. The pages remain drafts until the operating details and controls are finalized. The old shared company policy is not the source of retention promises for this version.

## Observed data flows

| Data | Candidate evidence | Draft disclosure / purpose |
| --- | --- | --- |
| Device position, selected city/address and searches | [WeatherUtil](../../client/www/js/service.weatherutil.js) sends coordinates/address in weather/geocode paths. GPS positions are rounded to three decimals; searched locations can retain greater precision. | Location and search-related data for weather/geocoding. Three-decimal GPS still meets Apple's precise-location definition. Do not describe requests as anonymous or ephemeral without log/cache evidence. |
| Notification token, device UUID, city coordinates/name, settings/language | [Push](../../client/www/js/service.push.js) `_makePostObj` binds these in one payload. Mongo [push](../../server/models/modelPush.js) and [alert](../../server/models/alert.push.model.js) models have no TTL. Optional [SQLite](../../server/lib/pushStore/sqlite.js) and [S3 coordinator registry](../../server/lib/pushCoordinator/registry.js) also require review against the actual deployed store. | Device identifiers and location for notification functionality. Device linkage exists even without an account. Disabling a setting, deleting a registration and uninstalling are different operations. An S3 setting removal persists the device document; it does not prove erasure of the endpoint, UUID or object versions. |
| Screen, weather-load/fetch outcome, saved-city action, permission outcome, banner interaction | [Monetization](../../client/www/js/service.monetization.js) accepts bounded fixed fields; [Util](../../client/www/js/service.util.js) drops old raw labels/UUID forwarding. | Product interaction/performance for analytics. Native SDK installation/device/session information remains separate from the custom-event whitelist. |
| Ad interactions, approximate IP-derived location, identifiers, SDK diagnostics | [AdMob bridge](../../client/www/js/service.admobemi.js) uses UMP and retains the release ad gate on consent failures. Google describes automatic SDK collection/sharing. | Third-party advertising, analytics and fraud prevention. Do not declare “no data shared” merely because the app has no account or uses limited ads. |
| Crashes/device and installation information | [Package configuration](../../client/package.json) enables Firebase Crashlytics. | Crash/diagnostic data for app stability; actual delivery and retention settings still require account/device verification. |
| Installation and configuration information | Firebase Messaging auto-init and Remote Config are enabled; [Monetization](../../client/www/js/service.monetization.js) fetches two banner settings. | Identifiers/configuration metadata for notifications and app functionality. A configuration fetch is not an anonymous local setting. |
| Support email and diagnostic attachment | [Util.sendMail](../../client/www/js/service.util.js) opens a user-controlled email draft containing app version, device UUID and user agent. | Contact/support data if sent. The user can edit the draft. Verify the real inbox and deletion process before publishing support commitments. |

Weather/geocoding can be served through AWS and forwarded to provider services. Exact active fallback providers, processor status, international-transfer details and log retention need deployment/account evidence. See [existing source inventory](../rewrite/security-and-privacy-inventory.md#3-personal-and-device-data); its legacy UA/Fabric/receipt claims do not describe the new candidate. Fabric and app purchases are removed from the maintained client.

## Candidate configuration findings

- AK approved **주식회사 플라잉**, privacy contact **김동환 / 제품팀**, and **todayweather@wizardfactory.net**. General audience, not specifically children-directed; documents limited to KO/EN/JA for Cordova TodayWeather.
- **Superseded for the native apps on 2026-11-24:** usage analytics is on by default outside the EEA, the UK and Switzerland, with an opt-out; see [monetization](monetization.md#usage-analytics-on-by-default-2026-11-24-2660). The finding below records the Cordova 1.1.x behavior and still describes the opt-in regions.
- Analytics native defaults and all four consent categories start disabled/denied. `Monetization` reads only the dedicated `twAnalyticsConsentV1` explicit choice, never treating prior SDK defaults as consent. The settings menu offers optional Allow and Decline/withdraw; malformed/missing choices remain off. JS events stop immediately on withdrawal, and native consent/collection updates guard stale callbacks. Advertising storage/user data/personalization remain denied even after analytics consent. Historical events are not automatically purged by withdrawal.
- FirebaseX2.0.2 install variables do not write iOS collection/consent Info.plist defaults. `config.xml` explicitly supplies them. Verify the built plist, not only package options. Existing SDK runtime preferences can override defaults on upgrades; validate the currently published app's upgrade path on physical devices before asserting absence of pre-JS traffic.
- Android requests disabled Analytics ad-ID collection. That setting covers Analytics only: the Google Mobile Ads SDK still merges `com.google.android.gms.permission.AD_ID`, even with `ADD_AD_ID=false` (observed in debug and development APKs on 2026-11-07, #2871; the release AAB was not inspected). Declare advertising-ID use for ads in the Play data-safety and advertising-ID forms, and inspect the release manifest and actual AdMob processing. Denied Analytics is not a claim that Ads, Crashlytics, Messaging or Remote Config collect no data.
- iOS selects Core Analytics and disables Analytics IDFV/ad-network registration; Analytics does not use IDFA. Since #2945 the app asks for App Tracking Transparency through UMP (see [iOS App Tracking Transparency](#ios-app-tracking-transparency-2945)). The guarded `ios-ad-privacy.js` prepare hook removes unused GTM from the generated Analytics package (it otherwise pulls IdentitySupport back in), applies the AdMob request rule and checks the purpose strings. A GTM container or unsupported plugin request/dependency anchor fails the build. This is current source/build intent, not a whole-app tracking certification; final archive/network/SDK manifest review remains required.
- iOS location purpose strings: App Review rejected the 1.1.0 submission for `cordova.plugins.diagnostic`'s placeholder Always-location text (#2855). The app requests only when-in-use authorization, but the plugin still injects the Always keys and compiles code that requests Always authorization, so `config.xml` overrides all three location keys with a foreground-only description instead of deleting them. [ios-location-purpose.test.cjs](../../client/test/ios-location-purpose.test.cjs) guards the overrides. Re-check the generated `App-Info.plist` after plugin upgrades or when adding a diagnostic module, because each module injects its own placeholder.
- App privacy manifest now marks location/device ID linked because push associates coordinates with UUID/token. SDK manifests remain separate evidence and must be reconciled for final declarations.
- No universal schema TTL exists. Source-only tracing also found 60-day cleanup for selected alarms in a send pipeline; it does not establish deployed cleanup for all alarm/alert records, optional SQLite/S3 storage or logs. See the [retention/deletion controls](store-data-retention.md). No customer record deletion or retention setting was applied in this phase.
- Raw notification logging remains a release gap: [client Push](../../client/www/js/service.push.js) logs registration objects and lists, and [batch registration route](../../server/routes/v000902/route.push.update.list.js) logs tokens and complete bodies. The custom Analytics whitelist does not redact these logs. The support email draft still includes UUID/user agent; minimizing that prefill remains separate from allowing the user to edit it.
- Existing AWS evidence includes HTTP origin hops. Current all-data transport encryption is not yet verified; client HTTPS/Google TLS does not establish every hop.

## Store answer worksheet

These are candidate selections, not submitted answers. Collection includes SDK behavior, and Apple/Play taxonomies differ.

| Field | Candidate answer | Outstanding confirmation |
| --- | --- | --- |
| Collect user data | Yes | Final SDK/version and traffic check |
| Precise location | Collected for weather/geocoding and optional notification features | Apple linked: yes for notification records. Play exact precise/coarse mapping and optionality must cover each actual flow. |
| Approximate location | Include IP-derived SDK advertising location | Exact SDK/settings and purposes |
| Device/other identifiers | Collected for notifications, configuration, analytics and advertising | Final Android AD_ID permission; iOS IDFV/IDFA/ATT and SDK tracking behavior |
| Product interactions / advertising data | Collected; advertising SDK sharing included | UMP choices, analytics consent and actual account integrations |
| Crash/performance diagnostics | Collected by enabled SDKs | Final archive privacy report and account retention |
| Support contact/content | Review optional-disclosure criteria before selection | Final inbox and support process; no in-app account registration |
| Linked to user (Apple) | Include data associated with device identifiers; lack of login is insufficient | Final per-data-type treatment |
| Tracking (Apple) | Yes, after ATT permission: Device ID (advertising identifier) used by AdMob for third-party advertising and measurement | Allow (2026-11-13) and a direct decline after a fresh install (2026-11-15) verified on a device; answers published with 1.1.2; the Xcode privacy report of the final archive remains (#2945) |
| Shared (Play) | AdMob sharing must be included | Assess service-provider exceptions per recipient instead of applying them to every SDK |
| Ephemeral-only location | Not established | URL logs, caches and stored push coordinates prevent a blanket assertion |
| All data encrypted in transit | Not verified | Recheck every user-data network hop |
| Deletion request supported | Pending operating process | Confirm mailbox, identity matching, provider deletion and response handling |
| Account creation | No current weather-app account flow found | Correct old App Review `demoAccountRequired=true` in the next version |

Age-rating draft: advertising is present; no chat/social-network/user-generated-content feature was found in the inspected weather flow. Air-quality health guidance exists, so review the health/wellness question explicitly. New null fields are unanswered, not “No.” Do not automatically reuse the old rating.

## iOS App Tracking Transparency (#2945)

AK approved ATT on 2026-11-13 ([#2660 decision](https://github.com/WizardFactory/TodayWeather/issues/2660#issuecomment-6841327261)).
It replaces the 2026-10-01 "no ATT request" direction for iOS. Purpose: personalized advertising and ad measurement
through AdMob only. Firebase Analytics may not use IDFA. Android is unchanged.

Source behaviour (not yet device evidence):

- UMP shows the GDPR message where it applies, then the AdMob IDFA explainer or the system ATT prompt. The app code
  never requests ATT itself ([adapter](../../client/www/js/service.admobemi.js)). The adapter starts banner requests only
  after the SDK started and the consent call answered.
- The [prepare hook](../../client/scripts/ios-ad-privacy.js) copies the [request rule](../../client/scripts/ios-ad-request-rule.h)
  into the generated plugin source. A request is personalized only when ATT is authorized and, where
  `IABTCF_gdprApplies` is 1, TCF purposes 1, 3 and 4 are consented. Denied, restricted, not determined and unavailable
  keep `npa=1` and the publisher first-party ID off.
- Purpose strings for ko, en, ja, zh-Hans and zh-Hant are in `client/resources/ios/tracking/`. The build fails when one
  is missing. [Tests](../../client/test/ios-ad-privacy.test.cjs) run the rule for every status and each guard.
- For Analytics opt-in users the app sets the user property `att_status`. No advertising identifier is sent to Analytics.
- The Google Mobile Ads SDK 13.3 privacy manifest in the build marks only Device ID as used for tracking. The app-level
  manifest in `config.xml` covers the app's own code, which does not track; check the aggregated Xcode privacy report
  of the final archive.

App Store Connect answers to submit with the release (AK-owned, not submitted by this change):

| Question | Answer to submit |
| --- | --- |
| Data used to track you | Identifiers: Device ID |
| Device ID purposes | Third-party advertising; keep the existing app functionality and analytics answers |
| Advertising data, product interaction, coarse location, diagnostics | Collected by the Ads SDK, not used for tracking per its manifest; keep as collected data |

Device evidence of 2026-11-13 ([record](../evidence/tasks/issue-2945/README.md)): the IDFA explainer is published; on an
iPhone the explainer came before the system prompt, the prompt showed the Korean purpose string, Allow gave
`authorized` with a personalized request, turning tracking off gave `denied` with `npa=1`, no second prompt appeared,
and a 1.1.1 build without a purpose string showed no prompt and kept running.

The App Store privacy answers were published on 2026-11-13 and 1.1.2 was approved. Remaining gate: whether the ATT
alert follows a refused GDPR message. The updated policy pages were uploaded on 2026-11-13
([record](../evidence/tasks/issue-2945/README.md#policy-page-upload-2026-11-13)).

### Settings shortcut for users who did not allow tracking (#2990)

AK decided on 2026-11-15 that iOS shows the tracking choice again without a new prompt. Apple permits "a shortcut to
Settings" for a user who turned tracking off for the app
([User Privacy and Data Use](https://developer.apple.com/app-store/user-privacy-and-data-use/)); it forbids manipulation,
gating and incentives (App Review Guidelines 5.1.1(iv) and 5.1.2(i)).

- The side menu shows 추적 허용 설정 (Tracking permission) with 허용됨 or 허용 안 함 below 광고 개인정보 선택 for
  `authorized` and `denied`.
- While the status is `denied`, the hourly, daily and air pages end with AK's text "TodayWeather는 광고 수익으로
  운영됩니다. 관심사에 맞는 광고를 원하면 iOS 설정에서 추적을 허용할 수 있습니다. 기능은 어느 쪽이든 같습니다." and the
  button 설정 열기 (Open Settings). It is page content, has no close control (AK's choice) and blocks nothing.
- Both open Settings > TodayWeather. The status comes from the read-only `twAdPrivacyState` action; nothing prompts.
- The elements exist only in the iOS bundle, added at build time by
  [`ios-tracking-settings.js`](../../client/scripts/ios-tracking-settings.js) from
  [`client/resources/ios/tracking-settings/`](../../client/resources/ios/tracking-settings/). Android does not show them.
- Review risk: a notice on three pages that cannot be closed is the part most likely to be read as pressure. The wording
  states the choice and its effect only. Explain it in the App Review notes of the release that ships it (see the
  [release runbook](cordova-store-release.md#ios-tracking-settings-shortcut-2990)).
- Device evidence: [#2990 record](../evidence/tasks/issue-2990/README.md).

### iOS SKAdNetwork registration and ad-measurement consent (#3409)

AK decided on 2026-12-11 (`#3409`) to collect necessary measurement data actively while asking only the minimum
consent legally or platform-mandated by applicable law (EEA/UK/CH), Apple ATT and Google Play:

- **SKAdNetwork registration:** `ios/Support/Info.plist` sets `GOOGLE_ANALYTICS_REGISTRATION_WITH_AD_NETWORK_ENABLED`
  to `true` for Apple SKAdNetwork anonymous, aggregated install attribution. `FirebaseAnalyticsCore` (no
  `IdentitySupport` / IDFA) and `GOOGLE_ANALYTICS_IDFV_COLLECTION_ENABLED = false` remain unchanged. Apple states
  that SKAdNetwork does not require ATT and does not constitute tracking.
- **Separate ad-measurement consent (`ad_storage`, `ad_user_data`):** `ad_personalization` stays `.denied` in every
  case, `GOOGLE_ANALYTICS_TCF_DATA_ENABLED` stays `false`, and all four `GOOGLE_ANALYTICS_DEFAULT_ALLOW_*` plist
  defaults stay `false`. At runtime, `ad_storage` and `ad_user_data` are granted only while `UsageAnalytics` is
  collecting, iOS ATT is `authorized`, and UMP consent has resolved (`AdsConsent.hasResolvedUmpConsent`, excluding
  debug fallback): outside EEA/UK/CH when `IABTCF_gdprApplies != 1`, both are granted; where GDPR applies
  (`IABTCF_gdprApplies == 1`) or in opt-in/unknown regions, explicit TCF v2.2 consent for Google Advertising Products
  (vendor 755) + Purpose 1 (`ad_storage`) and Purpose 1 & 7 (`ad_user_data`) is required. Revoking ATT, withdrawing
  TCF consent or turning usage analytics off denies the affected signals immediately.
- **Android:** unchanged by `#3409` (keeps all three advertising consent signals denied).
- **Release-gate completion (`#3420`, 2026-12-12):**
  - **7-language policy hosting (`#2613`):** expanded `client/fastlane/privacy/` to 21 pages across `ko`, `en`, `ja`, `de`, `es`, `fr`, and `pt` (`{privacy,terms,support}{,.en,.ja,.de,.es,.fr,.pt}.html`, including `#3409` and `#webapp` disclosures), updated WebApp/iOS/Android policy URL routing and tests, uploaded all 21 HTML objects to `https://todayweather.ai/mobile/`, invalidated CloudFront, and verified HTTPS 200, `text/html; charset=utf-8`, matching SHA-256 hashes, and unchanged protected root/stylesheet/`app-ads.txt` baselines (raw receipts remain in ignored `reports/`).
  - **iOS Privacy Manifest & App Store Connect reconciliation:** inspected [PrivacyInfo.xcprivacy](../../ios/TodayWeather/PrivacyInfo.xcprivacy) and pinned SPM SDK manifests (`FirebaseAnalyticsCore 13.1.1` / `GoogleAppMeasurement 13.0.1` ship no embedded `PrivacyInfo.xcprivacy`, exclude `IdentitySupport`/IDFA, keep `IDFV = false` and `TCF = false`, and SKAdNetwork registration is excluded from Apple tracking; `GoogleMobileAds 13.12.0` marks only `DeviceID` for tracking alongside linked `CoarseLocation`, `AdvertisingData`, and `ProductInteraction` and unlinked diagnostics; `UserMessagingPlatform 3.1.0`, `FirebaseCrashlytics 13.1.1`, `FirebaseInstallations`, `FirebaseMessaging`, `FirebaseRemoteConfig`, and `GoogleDataTransport` mark `NSPrivacyTracking = false`). With AK's approval on 2026-12-12, reconciled and published live App Store Connect App Privacy declarations (keeping `Device ID` as the sole tracking identifier; updating `Product Interaction`, `Advertising Data`, `Device ID`, and `Coarse Location` purposes/linkage for `#3409` ad measurement and AdMob/UMP manifests; aligning Crash/Performance/Other Diagnostics and Customer Support purposes) and updated iOS `2.2.1` draft Support URLs across all five configured locales from the legacy Facebook link to `https://todayweather.ai/mobile/support{,.en,.ja}.html` (Privacy Policy URLs already pointed to `/mobile/privacy{,.en,.ja}.html`). Play Console Privacy Policy URL (`https://todayweather.ai/mobile/privacy.html`) and Data safety/Advertising ID declarations remain actioned and unchanged by `#3409`.
  - **GA4 iOS SKAdNetwork 4.0 conversion value schema:** configured and saved a 3-window schema on the TodayWeather iOS GA4 data stream with conversion-value lock disabled and Firebase SDK application / linked Google Ads export enabled — Postback 1 (0–2d): `First open` (fine `1` / coarse Low, `first_open` ≥1), `Returning session (2-3)` (fine `2` / coarse Medium, `session_start` 2–3), `High engagement (4+ sessions)` (fine `3` / coarse High, `session_start` ≥4); Postback 2 (3–7d): coarse Low (`session_start` 1–2), Medium (3–5), High (≥6); Postback 3 (8–35d): coarse Low (`session_start` 1–4), Medium (5–14), High (≥15).
  - **Remaining general release gate:** still run a final Xcode Archive Privacy Report check on the signed release candidate binary before App Store submission.

## Decisions and remaining publication gates

AK answered all operator/contact/consent/scope questions on2026-10-01. The app changes and KO/EN/JA privacy/terms/support documents implement those directions; review banners remain because operating retention, recipient/country details, secure deletion verification and physical-device evidence are incomplete. The [retention runbook](store-data-retention.md) contains the operating limits, evidence gates and mailbox procedure. These choices do not approve guessed store declarations.

On 2026-10-03 AK named 김동환 as final document approver and policy/store-disclosure
maintenance owner, and confirmed the proposed Analytics 2-month, BigQuery 90-day,
resolved support 1-year and completed deletion-audit 1-year limits. The 90-day
server-log limit was already confirmed. Actual settings and cleanup still need
verification; do not remove review banners or claim final-text approval from these decisions.

- Verify actual consent grant/refusal/withdrawal/restart on native devices and the upgrade path; inspect compiled manifests/plists and SDK request behavior.
- Apply and verify actual retention/expiry and secure device ownership verification before final document promises.
- Finalize processing roles/countries/legal bases and any category-specific preservation exceptions.
- Confirm final privacy/support/terms pages and effective date, then review Play Data safety/Apple privacy/age answers. Play screenshot commit currently refuses missing Data safety; repeat only after that declaration exists.

## Official references

- [Apple privacy definitions and device linkage](https://developer.apple.com/app-store/app-privacy-details/): three-decimal location is precise; device-linked data can be linked to a user even without an account.
- [Google Play Data safety definitions](https://support.google.com/googleplay/android-developer/answer/10787469): disclose SDK and pseudonymous collection; classify sharing and transient processing separately.
- [AdMob Android disclosure](https://developers.google.com/admob/android/privacy/play-data-disclosure) and [iOS disclosure](https://developers.google.com/admob/ios/privacy/data-disclosure): SDK collection includes ad interactions, identifiers, diagnostics and IP-derived location. The current Android guide describes25.5.0; our configuration pins25.3.0, so verify the actual candidate rather than claiming exact runtime equivalence.
- [Firebase privacy](https://firebase.google.com/support/privacy): Messaging/Remote Config/Crashlytics process installation data; location and retention vary by service.
- [Analytics collection and advertising controls](https://firebase.google.com/docs/analytics/ios/configure-data-collection): collection and advertising uses have separate controls; persisted SDK choices must be respected.
