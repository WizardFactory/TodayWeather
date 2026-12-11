# Cordova store release — TodayWeather 1.1.0 (#2605)

> **Historical.** AK decided on 2026-11-26 that no new Cordova build will be released on any store, including a fallback or rollback build. Keep this runbook as a record of the 1.1.x releases; do not follow it for a new release.

TodayWeather uses the existing Cordova npm build scripts. This release excludes widgets and purchases, keeps AdMob, and requires physical-device notification/advertising checks. TodayAir is outside scope. Do not use the old product Gulp release tasks to prepare this version.

## Release order for the next version

Follow this order from a clean checkout of the reviewed release commit. Keep the original working tree and previous release artifacts intact. A document update, successful upload, saved track configuration, review approval and tester availability are different completion states.

1. **Freeze scope and versions.** Record the Git SHA, package/bundle ID, Android version code, iOS marketing version/build number, target/minimum OS, target tracks and intended testers. Read existing store versions before choosing unused version numbers. Rebuild after a source change; do not relabel an older binary. Check upgrade behavior and the OS support lost when excluding legacy APKs.
2. **Restore credentials and validate access.** Restore the established private release backup using its manifest and restore instructions. Keep the Android keystore/signing configuration, Google JSON, Apple API key, iOS certificate/private key or encrypted P12, P12 password and provisioning profile outside Git. Use separate build and store environment files. Run authenticated metadata exports before building. The current Google identity can manage the app/test tracks but has no production-release role; prepare an explicitly authorized production change through an already authorized operator, rather than silently widening the service account.
3. **Check packaging and signing before upload.** Inspect Play App Signing enrollment. This legacy app used a self-signed APK because enrollment was absent; an AAB build alone does not establish upload eligibility. On iOS, confirm a valid distribution identity with its private key and an App Store profile matching the bundle ID, team and production push entitlement. Renew only missing/expired assets; ordinary releases should reuse valid signing material.
4. **Complete content and declaration prerequisites.** Export current descriptions, screenshots and declarations. Reconcile widget/purchase removal, provider notices and the actual SDK behavior with the binary. Check Play Data safety, health, ads/advertising ID, app access, government/financial and applicable permission forms. Check Apple privacy, age rating, app access and required account actions separately. A missing account system does not make weather coordinates or SDK data uncollected. Use the privacy worksheet; do not copy every previous answer without checking the new version. Publish approved policy changes first, verify HTTPS and all required languages, then save and verify the store URLs. A saved URL or draft label is not evidence of a finalized policy.
5. **Build and verify artifacts.** Install client dependencies from the lockfile and use the release scripts below. Record build-tool versions and command-local Android SDK/JDK and `DEVELOPER_DIR` settings. Verify Android signing certificate continuity, package/version/minimum/target SDK and permissions. Verify iOS code signature, embedded profile, bundle/version, entitlements and compiled privacy defaults. Confirm real AdMob app IDs/units and Firebase configuration, absence of removed SDK/features, and that bundled application code corresponds to the release SHA. Record artifact SHA-256 and preserve the signed binaries.
6. **Stage Android testing.** Upload an eligible APK/AAB once, select the intended testing track, and inspect the exact version-code list before committing. The open-testing API track is `beta`; `alpha` is the existing closed-test track. Do not copy production into a test release or change unrelated tracks as a routine operation. When replacing a removed/noncompliant legacy release, inspect *all* active tracks and, within the separately authorized replacement scope, exclude affected old artifacts. Commit with manual-review handling and read the resulting configuration through a fresh edit. Abort a failed temporary edit; do not claim its accepted upload persisted.
7. **Request Google review, then control publication.** In Publishing overview, inspect the exact pending rows, including metadata changes saved after the binary. Keep managed publishing enabled when production must wait for beta acceptance. Confirm pre-review checks complete and the intended changes are under review. After approval, inspect which changes the publish action will publish; release only the authorized test scope when the Console permits it. If production is bundled in the same action, keep it held and resolve the scope first. Verify the open-test countries/eligibility, tester opt-in page and an actual Play installation of the intended version. API `completed` describes rollout configuration and does not prove review approval or public availability.
8. **Upload and activate internal TestFlight.** Export a correctly signed IPA and use the API-key upload lane. Poll the specific build until processing is `VALID`. Resolve any export-compliance question using the current binary and operator-confirmed classification; do not copy a past answer mechanically. Read the existing internal group settings and attach/enable the build only as necessary. Verify both the build's internal testing state and group membership before retrying a write. Keep external beta review and App Store production submission separate from internal testing.
9. **Accept the beta on physical devices.** Check upgrade/storage preservation, current-location and city weather, notification registration/delivery/tap, real ads and consent/withdrawal, and startup/crash behavior. Read back the tester-installed version. Record failures against the exact artifact. Production publication requires this acceptance; TestFlight availability and Play review approval alone are insufficient.
10. **Close the release record.** Post a sanitized result to #2605, link any documentation follow-up to #2660, and commit maintained source/runbook changes. Retain private manifests, hashes, previous metadata and exact artifact versions. Back up newly issued/changed credentials privately and verify recovery, rather than creating fresh keys each release. Keep generated exports and receipts under ignored reports per the [artifact policy](../development/artifact-retention.md).

### Automation coverage and remaining work

| Operation | Maintained implementation | What still needs explicit handling |
| --- | --- | --- |
| Build-input recovery | `npm run release:fetch` | Downloads five configured build files, preserving existing files unless forced; it does not restore Apple API/signing keys or store-auth files |
| Store metadata export | `store:export:android`, `store:export:ios` | Policy enforcement and some declaration/review details require Console inspection |
| Android build | `build:android:release` | Produces an AAB; use the legacy APK branch below until enrollment changes |
| Android upload | `store:upload:android` | Accepts **AAB only**, fixed `internal`/`draft`; it is not an APK/open-beta/promotion lane |
| iOS preparation/upload | `build:ios:release`, `store:upload:ios` | Xcode archive/export, processing, compliance and internal-group verification remain separate |
| APK/open-beta and all-track recovery | Verified during the 1.1.0 recovery through scoped API operations and Console | No maintained lane yet; use the documented transaction/review checks, not a missing script from another machine's ignored reports |
| Final review/publication | Operator-controlled Console steps | No maintained production/App Store submission lane; account-holder actions and policy forms are not universally covered by public APIs |

To reduce future browser work, the next automation increment should add tested APK/internal-or-beta upload, read-only track/build status, existing-group TestFlight activation/readback, and a private release manifest. Keep production promotion separate. Require fixed app identity, explicit track allowlists, artifact hashes, abort-on-error, fresh readback and safe retry handling. Do not label the current workflow fully automated before these commands exist in the repository.

### Troubleshooting

For upload, signing, permission, review or tester-access failures, use the [symptom-based troubleshooting guide](cordova-store-troubleshooting.md). It records checks, bounded recovery actions and completion criteria, with dated 1.1.0 evidence. Follow its [retry boundaries](cordova-store-troubleshooting.md#before-retrying) before repeating a failed operation.

## API authentication and local setup

Use Ruby 3.2 or later; macOS system Ruby 2.6 is insufficient for the installed Fastlane dependency set. From `client/`, run `bundle install` and copy `fastlane/.env.example` to `fastlane/.env`. The example contains file paths and identifiers only. Keep Google credentials and Apple `.p8` files outside Git. `client/.env` is the existing **build** configuration; `client/fastlane/.env` is separate **store** authentication.

- `TW_PLAY_JSON_KEY`: service-account JSON authorized for the existing `net.wizardfactory.todayweather` Play application.
- `TW_ASC_KEY_ID`, `TW_ASC_ISSUER_ID`, `TW_ASC_KEY_FILE`: App Store Connect API key identifiers and local private-key path.
- iOS signing remains in Xcode per the existing maintainer decision. The lane accepts an exported, signed IPA; it does not generate certificates or modify provisioning.

Verify `ruby -v` and `bundle exec ruby -v` resolve the same supported Ruby. In the macOS release session, invoking Homebrew `bundle` followed by an unqualified system `ruby` failed before any API request; use a consistent PATH or an explicit Ruby executable. Set `DEVELOPER_DIR` to the installed full Xcode for archive/export without changing global selection.

All lanes require API credentials and fail before an upload when required files are missing. They do not fall back to Apple ID login. Operation logs contain action/result and an error class, never credential values. Fastlane itself can produce additional diagnostics; keep verbose auth/debug logs private.

Apple team keys apply to every app in the team; their app access cannot be restricted to TodayWeather. An App Manager key also carries submission/release capabilities, even when these lanes only export metadata or upload a beta. App isolation requires an individual key belonging to a user whose app access is restricted; the current lanes require a team issuer ID and would need a tested authentication change for that alternative. See [Apple API key scope](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/). Read download UI state with output suppressed and emit only allowlisted, non-secret fields. Exported review information can contain private reviewer credentials/contact details: run exports with `umask 077`, retain them under ignored reports, and never copy them into docs or logs.

## Inspect current store state first

```sh
cd client
npm run store:lanes
npm run store:export:android
npm run store:export:ios
bundle exec fastlane android validate_listing
```

Each export uses a new UTC timestamp directory under ignored `reports/store-export/android` and `reports/store-export/ios` under the repository root. They are review inputs, not approved metadata. Play's publishing API uses transient edits for listing reads; supply init does not publish a release. No previous export is overwritten. These commands do not determine a policy-enforcement reason: preserve the actual Play suspension/removal notice separately. Account verification, legal consents, reinstatement and some declarations can still require the store's console.

## Build commands and upload boundaries

```sh
cd client
npm run build:android:release
# Only after confirming Play App Signing enrollment:
npm run store:upload:android -- aab:/absolute/path/to/app-release.aab
npm run build:ios:release
# Archive/sign/export an IPA with Xcode, then:
npm run store:upload:ios -- ipa:/absolute/path/to/TodayWeather.ipa
```

For the verified legacy APK route, first run `npm run build:android:release` to enforce release configuration and signing-input checks. Then, from the same prepared `client/` checkout, build the APK with the same private build configuration (resolve its absolute path from `TW_ANDROID_BUILD_JSON` and `TW_RELEASE_LOCAL_DIR`):

```sh
npx cordova build android --release --buildConfig=/absolute/path/to/private-build.json -- --packageType=apk
```

Record and verify the emitted APK with `apksigner verify --print-certs` and the Android manifest inspector before upload. Do not pass this APK as the `aab:` argument: the maintained lane accepts only an AAB. In Console, create a release on the intended test track, upload the verified APK (or reuse the already uploaded version from the library), inspect retained artifacts, enter release notes, save, review validation, then save to Publishing overview. The equivalent API flow is begin edit → upload/reuse APK → replace the explicitly selected track's release/version-code list → commit with manual-review handling → fresh readback. A production change needs an identity that already has that permission.

The maintained Android upload lane always uploads to the `internal` track with `release_status: draft`. It preserves existing listing text, images, screenshots and changelogs; the draft must subsequently be reviewed and activated before testers receive it. An extra `track:production` argument does not change the lane's destination.

iOS uploads the binary to TestFlight and returns without waiting for processing. It does not submit external beta review or distribute externally. This lane does not prevent App Store Connect's existing internal-group settings from making a processed build available to internal testers. Check processing/upload validation afterward.

The text validation lane reads the existing production release because Supply requires a release even for metadata-only validation. It requests no binary upload, rollout, promotion, screenshots/changelog upload or commit. During the initial 1.1.0 recovery, Google rejected this validate step with a manual-review requirement (`changesNotSentForReview`); that attempt was not successful validation. The temporary test edit was discarded after the investigation. Internal drafts set `changes_not_sent_for_review: true` explicitly.

No APK/open-beta, production promotion, committed metadata-upload or App Store submission lane is configured. Add these after inspecting the current listing, fixing the Play enforcement cause and reviewing provider/privacy conditions. A successful upload does not establish review approval or production availability.

## Versioned listing drafts

`client/fastlane/metadata/android/` contains proposed six-language Play descriptions/titles/short descriptions/notes; `client/fastlane/metadata/ios/` contains names/subtitles/keywords/descriptions/notes for all five current Apple locales (`en-US`, `ja`, `ko`, `zh-Hans`, `zh-Hant`). These began as local 1.1.0 drafts (Android versionCode 100090), compared against API exports but not approved or uploaded. They include KMA/AirKorea/KASI credits, Visual Crossing credit and provisional-data/official-warning cautions; the subtitles avoid unverified notification promises. At 1.1.0 they also stated that the Cordova app had no widgets (the iOS Korean keywords and both Chinese app names dropped widget terms for the same reason); since 2026-11-22 (#3122) the descriptions describe the native apps' widgets instead, and on 2026-12-11 (#3411) the iOS `ko`/`en-US`/`ja` titles, subtitles, keywords, `ko` promotional text and Android `ko-KR` title and descriptions were updated in the repository drafts (not yet uploaded to live stores) to index native widgets and deduplicate search terms without government agency names. Four old Play titles exceed the current 30-character limit; draft fields satisfy the applicable limits.

The store screenshots were replaced on 2026-11-22 (#3122) by ad-free captures of the native apps, which both stores ship (Play production 2.0.0, App Store 2.0.1). The earlier package (2026-10-01, Cordova app with Google test ads, still visible in Git history) went live on the App Store; its Play upload was never committed. The [asset manifest](../../client/fastlane/screenshots/manifest.json) lists every maintained file, dimensions, hashes, devices and the capture conditions. Four app views cover comparison, expanded hourly weather, daily forecasts and air quality, with Seoul saved; the widget images follow (Play: the launcher page with the forecast and clock widgets, then the one with the current weather and air quality widgets; App Store: the Home Screen with the Temperature Curve and Classic Color medium widgets). The widgets were placed through the launcher's own pin confirmation and SpringBoard's widget gallery and show the weather the app had just loaded. Each Play locale was captured on a freshly booted device in that system language, so the launcher and the clock widget use it.

| Store | Assets | Verified store state (2026-11-24) |
| --- | --- | --- |
| Play | Six 1080×1920 RGB JPEG phone images each for en-US, ja-JP and ko-KR (four app screens, two widget pages), from the app and system in that language | AK-approved. The 2026-11-22 edit (six listing texts and the 18 images) was rejected on 2026-11-23 under the Misleading Claims policy: the description presents government information without a link to the original source. The descriptions then gained an official-source block (KMA, AirKorea, Korea Environment Corporation, KASI URLs) and the Korean title dropped 기상청. After a rejection the API accepts a commit only with `changesNotSentForReview=true`; the edit was committed that way (texts and image SHA-256 read back) and its 21 store-listing changes were sent for review from Play Console's publishing overview on 2026-11-23. Google approved them the same day and they were published from the publishing overview (managed publishing) on AK's instruction. The previous texts are kept under ignored reports. On 2026-11-24 the six full descriptions with the widget paragraph after the introduction were committed through the API (each checked to differ from the store's only in paragraph order) and sent for review; Google approved them and they were published from the publishing overview the same day (the six descriptions read back equal to the files, the 18 images unchanged). Release notes are not part of the listing: neither 2.0.0 (200003) nor 2.0.1 (200010, in production since 2026-11-24) mentions the widgets. Play Console cannot update a release that is rolled out to 100% ("100% 진행된 출시는 업데이트할 수 없습니다"), and the release service account has no production permission, so `changelogs/200003.txt` (ko-KR, en-US) stays a draft: use its widget sentence in the notes of the next Android release. |
| Apple | Five 1320×2868 iPhone 6.9-inch PNGs and five 2064×2752 iPad 13-inch PNGs (four app screens and the Home Screen widgets), primary ko. Since 2026-11-23 each is the capture in the marketing frame with a Korean heading, as on Play; the 2026-11-22 files were the bare captures | Version 2.0.2 with build 1 was first submitted on 2026-11-23 with the bare captures and release notes about stability only. On 2026-11-24 that submission was cancelled (a version in review cannot change its images or texts; the version became `DEVELOPER_REJECTED`), the two sets were replaced by the ten framed images (all `COMPLETE` with matching source MD5), and the descriptions and What's New of all five locales were set from `client/fastlane/metadata/ios/` (read back equal). It was then submitted again and approved: 2.0.2 is `READY_FOR_SALE` since 2026-11-24 with a phased release, so the App Store shows the framed images, the widget paragraph and the widget release notes. Version 2.0.3 (in review) carries the same two image sets. |

Play's zh-CN/zh-TW and Apple's en-US/ja/zh-Hans/zh-Hant have no independent screenshots; primary-language fallback remains (Play's `de-DE` gained six framed 1080×1920 phone screenshots in the repository package on 2026-12-11 under #3411, not yet uploaded to Play). Icons and feature graphics were preserved. Since 2026-11-22 the descriptions in `client/fastlane/metadata/` describe the native widgets (iOS small and medium widgets in three designs; Android current weather, forecast, clock and weather, and air quality widgets in three styles) in place of the 1.1.x sentence that no widgets were included. Play shows these texts since 2026-11-23 with the widget paragraph after the disclaimer. Since 2026-11-23 the files place that paragraph directly after the introduction, before the data sources (same sentences, moved); both stores show that order since 2026-11-24 (App Store version 2.0.2, Play listing). Every description names its government sources with their official URLs and states that the app is not an official government app (Play's Misleading Claims policy requires both); titles name no agency and make no notification claim (#2626).

Capture: `android/tools/store/capture.sh` (`StoreCaptureTest`) creates a disposable AVD (Pixel 8 profile, API 36 Google APIs, 1080×1920 at 420 dpi, Asia/Seoul), cold boots it with wiped data per locale in that system language and deletes it on exit; `ios/tools/manual/run-manual-capture.sh --no-ads --store` creates its own simulator of the given one's type (iPhone 17 Pro Max, iPad Pro 13-inch (M5)) in Korean and deletes it on exit. No existing device is changed. Neither has ads: Android's test APK replaces the consent and Ads SDK platform, and iOS is built without ad units; the apps themselves have no switch that turns ads off. `client/fastlane/compose_store_screenshots.py` (its docstring has the full command with the capture directories, the crop, Chromium and the commits, as well as `--android-locales` and `--merge-manifest` for incremental Android-locale updates that preserve untouched locales in `manifest.json`) places each Android viewport (status and navigation bars removed) in the [HTML frame](../../client/fastlane/screenshot-frame.html) with the locale's heading, places each whole iOS capture (no bar removed, nothing masked, only the alpha channel dropped) scaled down inside the white border of the [iOS frame](../../client/fastlane/screenshot-frame-ios.html) with the Korean heading, rendered at the capture's own size, and writes the package and its manifest into the new directory only. The Android store capture and the composer refuse an existing output directory and never replace earlier results (the Android capture moves a locale into place only after its checks pass); give the iOS capture a new output directory each time, because it clears its own `raw/` and result bundle. Copy the inspected package over `client/fastlane/` and review `git diff` (Git keeps the previous package). No weather values or app text were retouched; values are the live data of the capture time.

### Screenshot-only API updates

Use the established store API credentials, never an owner browser login, for image uploads. Export current assets first and retain raw frames, old assets and private receipts under ignored reports. Validate the manifest hashes, dimensions, locale coverage and visual content before any write. Binary upload lanes above deliberately skip images; screenshot replacement is a separate operation.

For Play, use Fastlane Supply's existing API client: begin an edit for the fixed package, read/backup `phoneScreenshots`, clear only the three explicit locale sets, upload ordered files, then compare returned SHA256 hashes. Normally the commit must not set `changesNotSentForReview` (the API rejects it and sends the changes to review); after a rejected submission it is the reverse: the commit must set it to true and the changes are then sent for review from Play Console's publishing overview. Managed publishing holds approved changes until they are published in Play Console. A commit validates the whole listing, so an over-long live title blocks a screenshot-only change. Abort on failure; after success, read through a fresh edit and compare again, then abort that read edit. Do not modify text, icons, graphics or tracks without a separate decision.

For Apple, use the authenticated App Store Connect API through Spaceship: a live version's screenshots cannot change, so select the editable version (create the next version record when none exists) and the primary locale, and prove screenshot sets are separate from the live version before replacing them. Use `APP_IPHONE_67` for the 6.9-inch frames and `APP_IPAD_PRO_3GEN_129` for 13-inch frames. Upload in order, poll processing, read back ordered sets, require `COMPLETE` and compare `sourceFileChecksum` with local MD5. Keep errors/receipts private. Do not select a build, change review credentials or submit review in a screenshot operation. Preserve the old exported bytes for an explicit rollback.

Do not advertise push delivery before #2626 passes on physical devices. For the Cordova 1.1.x binaries, which had no widgets, widget claims and screenshots were removed from every locale; the native apps (2.0 and later) ship widgets. For a native release, make the images and descriptions match the widgets that binary supports. Keep imagery consistent with the binary. Maintain actual data-provider identity when a fallback serves an observation.

## Provider and privacy review

Use the [policy/disclosure evidence map](store-policy-evidence.md) to reconcile the
21 draft documents (seven `#2613` languages) with the exact release candidate, notification storage choice,
native SDK checks and store answers. Its source review does not clear deployment,
retention, deletion or final-document approval gates.

### Privacy/support hosting on the landing site

AK selected the existing `todayweather.ai` landing S3/CloudFront on 2026-10-01. The public review drafts are [privacy](https://todayweather.ai/mobile/privacy.html) and [support](https://todayweather.ai/mobile/support.html). They visibly remain review drafts. AK confirmed the operator/contact and optional Analytics/no-iOS-tracking direction on2026-10-01. On 2026-10-02 the operator requested the Play URL change, which appeared in the review list at the last observation. The pages still carry draft notices; the URL change does not complete retention/deletion, international-processing or runtime review. The root landing page is a separate asset.

The alias maps to a private regional S3 origin with OAC, empty origin path, HTTPS redirect and no edge navigation rewrite. The actual bucket name differs from the domain. Keep verified bucket/distribution/account identifiers in private deployment inputs. S3 versioning is enabled. The initial upload contained only `mobile/styles.css`, `mobile/support.html` and `mobile/privacy.html`. The approved continuation expanded the allowlist first to KO/EN/JA (9 files) and on 2026-12-12 (`#3420`, aligned with `#2613`) to all seven supported languages (`{privacy,terms,support}{,.en,.ja,.de,.es,.fr,.pt}.html`, 21 HTML files plus `styles.css`); never use bucket-root `sync --delete` or the PWA uploader for these documents.

For future updates, review the exact allowlisted document payload and set `AWS_PROFILE`, `LANDING_BUCKET`, `LANDING_ACCOUNT_ID` and `LANDING_DISTRIBUTION` from the verified landing inventory. From the repository root:

```sh
aws s3api put-object --bucket "$LANDING_BUCKET" --expected-bucket-owner "$LANDING_ACCOUNT_ID" --key mobile/styles.css --body client/fastlane/privacy/styles.css --content-type 'text/css; charset=utf-8' --cache-control 'public, max-age=300'
aws s3api put-object --bucket "$LANDING_BUCKET" --expected-bucket-owner "$LANDING_ACCOUNT_ID" --key mobile/support.html --body client/fastlane/privacy/support.html --content-type 'text/html; charset=utf-8' --cache-control 'public, max-age=300'
aws s3api put-object --bucket "$LANDING_BUCKET" --expected-bucket-owner "$LANDING_ACCOUNT_ID" --key mobile/privacy.html --body client/fastlane/privacy/privacy.html --content-type 'text/html; charset=utf-8' --cache-control 'public, max-age=300'
aws cloudfront create-invalidation --distribution-id "$LANDING_DISTRIBUTION" --paths /mobile/styles.css /mobile/support.html /mobile/privacy.html
```

For localized updates, upload only the changed, reviewed files from the 21 allowlisted HTML names above and invalidate those exact `/mobile/` paths; preserve the stylesheet unless changed. Before an overwrite, preserve existing object bodies/version IDs and the root landing hash. Record source SHA256, content type, cache metadata and resulting version IDs in ignored receipts. Verify public HTTPS 200/body hashes and browser navigation/styles, plus the unchanged landing root. Restore a preserved prior version/body when needed; do not change bucket ACLs, OAC, DNS or shared header policies for a document upload. Initial new review objects matched public bodies immediately, so that run needed no invalidation. On 2026-12-12 (`#3420`), all 21 localized HTML pages were uploaded, invalidated, and verified (HTTPS 200, `text/html; charset=utf-8`, matching SHA-256, unchanged root/stylesheet/`app-ads.txt` baselines).

See the [current privacy/data-flow worksheet](store-privacy-review.md) and the TodayWeather-specific [privacy](../../client/fastlane/privacy/privacy.html)/[support](../../client/fastlane/privacy/support.html) drafts. These drafts retain visible unresolved fields. Do not describe them as finalized merely because a store URL has been saved or submitted. Review hosting uses the existing todayweather.ai landing S3/CloudFront, at /mobile/privacy.html and /mobile/support.html. The worksheet distinguishes SDK collection from safe custom-event fields, device linkage from account login, and candidate answers from verified declarations.

| Provider | Release condition | Official reference |
| --- | --- | --- |
| KMA | Credit the specific source and preserve applicable third-party notices; inspect non-API images/indices independently | [Copyright policy](https://www.kma.go.kr/kma/guide/copyright.jsp), [forecast dataset](https://www.data.go.kr/data/15084084/openapi.do) |
| AirKorea | Source and provisional-data caution in app, operating-account evidence, and Type 3 no-alteration review; exact directly prescribed wording still needs confirmation | [Dataset](https://www.data.go.kr/data/15073861/openapi.do), [operating guide](https://apiweb.airkorea.or.kr/common/upload.pdf) |
| KASI | Credit recommended; catalog lists no license restriction | [Rise/set data](https://www.data.go.kr/data/15012688/openapi.do) |
| Visual Crossing | Near-data credit, equivalent data-error/official-warning cautions and account permission for cache/external delivery | [Current terms](https://www.visualcrossing.com/weather-service-terms/) |
| Google Air Quality/Geocoding | Near-data branding/source and applicable third-party notices; public Terms/Privacy and permitted storage | [Air policies](https://developers.google.com/maps/documentation/air-quality/policies), [geocoding policies](https://developers.google.com/maps/documentation/geocoding/policies) |
| OpenWeather | Confirm the account license and applicable Share-Alike or business terms; visible wording, link and logo where required | [FAQ](https://openweathermap.org/faq) |
| WAQI | Project and originating-agency credits plus explicit agreement for applicable for-profit use/cache/distribution | [API terms](https://aqicn.org/api/) |
| KAQ | Confirm current institution name, image/derived-data permission and required credit; historical app text is not approval evidence | [Provider site](http://www.kaq.or.kr/) |
| Kakao | Verify active geocoding use and account agreement; comply with trademark rules without implying partnership | [Policy](https://developers.kakao.com/terms/ko/site-policies) |

Keep provider review and source/caution notices current; do not represent an unresolved item as verified. Provider presence in the code is not evidence of production activation or contractual permission. Store credits do not replace mandatory in-app notices. The client About menu now exposes the existing translated KMA/AirKorea notice in every locale. Provider-specific fallback air attribution, links/branding and equivalent Visual Crossing cautions in the app still need implementation after the provider set is confirmed. Firebase/AdMob data collection, UMP, ATT, Apple privacy declarations, age rating and Play Data safety require a separate account/binary review.

## iOS App Tracking Transparency release steps (#2945)

The build asks for ATT only when the AdMob IDFA explainer message is published. None of these steps is performed by a
build or a merge; each needs AK's approval. Record each result in #2945.

State on 2026-11-15: steps 1 to 4 are done for iOS 1.1.2, which is live since 2026-11-14, except the EEA checks of
step 3. Step 5, the report, waits for adoption. The device record has the explainer and prompt order, Allow, a fresh install with a
direct "Ask App Not to Track" answer, the relaunch without a second prompt and both request modes; see the
[device evidence](../evidence/tasks/issue-2945/README.md). The message is published and live.

1. In AdMob Privacy & messaging, create the IDFA explainer message for the iOS app and publish it. Keep the existing
   GDPR message. Unpublishing the message is the switch that stops new ATT prompts without a release.
2. Right after publishing, open a shipped build that has no purpose string (1.1.1 or earlier) on a device and confirm
   that it starts, shows no ATT prompt and still loads ads. Unpublish the message if it misbehaves.
3. On a device with a fresh install of the new build, record: the explainer and the system prompt in that order, no
   second prompt after a relaunch, and the device console line `request_policy` for "Allow" (`authorized`,
   `personalized: true`) and for "Ask App Not to Track" (`denied`, `personalized: false`). With the EEA debug
   geography, record that the GDPR message comes first and what follows a refused GDPR message.
   Keep the captures in the [iOS manual](../user/cordova-ios/README.md) and selected evidence under
   `docs/evidence/tasks/issue-2945/`. Until the message is published the build shows no new screen.
4. Submit the App Store privacy answers from the [privacy review](store-privacy-review.md#ios-app-tracking-transparency-2945)
   and upload the updated policy pages with the procedure above.
5. Report match rate, show rate and eCPM before and after the release as described in
   [monetization](monetization.md#ios-app-tracking-transparency-measurement-2945).

`npx cordova prepare ios` stops when a purpose string is missing or the AdMob plugin source no longer matches the
reviewed anchors. After a string change, run prepare again; the hook refreshes the copies in `platforms/ios`.

## iOS tracking settings shortcut (#2990)

The first iOS version after 1.1.2 that contains #2990 shows the tracking row in the menu and, while tracking is not
allowed, a notice at the end of the hourly, daily and air pages ([privacy review](store-privacy-review.md#settings-shortcut-for-users-who-did-not-allow-tracking-2990)).
No store answer changes. Releasing it needs AK's approval like any version.

- `npx cordova prepare ios` adds the elements to `platforms/ios/www` and stops, naming the file, when
  `client/www/index.html` or one of the three tab templates no longer has its insertion point, a locale text is missing,
  or `client/www/locales` defines one of the `LOC_TRACKING_*` keys. Review the template change, then adjust the anchor in
  [`ios-tracking-settings.js`](../../client/scripts/ios-tracking-settings.js) and its
  [test](../../client/test/ios-tracking-settings.test.cjs).
- App Review note to add for that version: "Users who did not allow tracking see a short notice at the end of three
  weather pages and a menu row that open the app's page in iOS Settings. The app does not show the tracking prompt
  again, and every feature works the same whatever the choice."
- Before submitting, confirm on a device with tracking off that the notice and row appear and open Settings >
  TodayWeather, and that they change after the switch is turned on (see the
  [#2990 evidence](../evidence/tasks/issue-2990/README.md)).

## Developer website and app-ads.txt

AK selected `https://todayweather.ai` on 2026-11-07 (#2871). It is the developer
website for both store listings and the host of `app-ads.txt`. AdMob reads the file
from the developer-website host, or at most one domain level above it. The old
hosts fail: the Play listing's `todayweather.wizardfactory.net` returns 404, and the
App Store listing links a Facebook page. See the [dated evidence](../evidence/tasks/issue-2871/README.md).

1. From `client/` with the release `.env`, run `node scripts/make-app-ads.mjs > "$TMPDIR/app-ads.txt"`
   (not through `npm run`, whose banner lines would end up in the file).
   The script derives the single publisher line from `TW_ADMOB_APP_ID_ANDROID` and
   `TW_ADMOB_APP_ID_IOS`. It refuses sample IDs and IDs from different publishers.
   Keep the output out of Git.
2. Upload only this object, with the landing settings from the section above:
   `aws s3api put-object --bucket "$LANDING_BUCKET" --expected-bucket-owner "$LANDING_ACCOUNT_ID" --key app-ads.txt --body "$TMPDIR/app-ads.txt" --content-type 'text/plain; charset=utf-8' --cache-control 'public, max-age=300'`,
   then `aws cloudfront create-invalidation --distribution-id "$LANDING_DISTRIBUTION" --paths /app-ads.txt`.
   Record the version ID in an ignored receipt.
3. Verify `curl -sS -o public.txt -w '%{http_code} %{content_type}\n' https://todayweather.ai/app-ads.txt`.
   Expect `200 text/plain; charset=utf-8` and `cmp public.txt "$TMPDIR/app-ads.txt"` to succeed.
   The `http://` URL redirects there.
4. AK: in Play Console, set **Store settings → Store listing contact details → Website**
   to `https://todayweather.ai`. In App Store Connect, set the app version's
   **Marketing URL** to the same address; it becomes the product page's "Developer
   Website" link. It is version metadata: if the live version cannot be edited, set
   it on the next version submission. Confirm that both public listings show the new link.
5. AK: in AdMob **Apps → View all apps → app-ads.txt**, use "Check for updates" no
   sooner than 24 hours after each listing change. Record the status for both apps
   in #2871. A 404 or "not found" result means steps 3–4 do not match yet.

The first upload ran on 2026-11-07 and was verified with steps 1–3. Steps 4–5 are
still open. Rollback: restore the previous object version or delete the key; never
`sync --delete` the bucket.

## Verification and next gates

```sh
node --test client/test/payment-removal.test.cjs client/test/provider-notice.test.cjs
ruby client/test/store-release.test.rb
ruby -c client/fastlane/Fastfile
```

The lane tests stub Fastlane store calls to exercise missing-auth/artifact failure, fixed internal destination, preservation of metadata, TestFlight distribution options and API-only metadata export. They do not contact the stores, validate account permissions or upload a binary. `bundle exec fastlane lanes` separately checks loading against the installed Fastlane.

Before release, record the build revision, device/OS, upgrade-state preservation, push-token/delivery/tap results, real ads/consent, store upload validation, current listing diff and remaining declaration decisions.

### Initial audit findings and remaining release work

The 2026-10-01 audit found an existing Play removal involving the old Fabric SDK and missing Data safety, plus target-API/Billing warnings. The 1.1.0 recovery removed Fabric/purchases, verified target API 36, completed declaration preparation and excluded legacy artifacts across affected tracks. See the dated recovery table above; approval and public availability still require separate evidence.

Apple's initial audit found incomplete privacy/age-rating fields and obsolete demo-login information. A separate 1.1.0 manual-release metadata draft was prepared for the eight replacement screenshots while live 1.0.10 was preserved. Internal TestFlight delivery did not submit that App Store version or complete its listing/privacy review. Re-read the editable version, review access, age rating and privacy status before production submission; a failed public-API privacy read is not proof that a declaration is absent.

The initial Apple locale export referenced the old company privacy and Facebook support/marketing pages. This runbook records the later Play URL update separately; it does not claim Apple locale URLs were updated. Reconcile all store locales against the finalized mobile policy/support documents. Never work around an old URL's TLS failure by disabling certificate verification.

### Operating decisions and retention controls (#2660)

The approved operator is 주식회사 플라잉; privacy contact 김동환/제품팀; support/deletion inbox todayweather@wizardfactory.net. Documents are Korean, English and Japanese only, for Cordova TodayWeather/general audience. Analytics requires optional explicit consent with default-off and settings withdrawal; advertising stays separately governed by UMP. iOS request preparation enforces nonpersonalized ads/first-party-ID off, and removes unused GTM that otherwise adds IdentitySupport indirectly. Exact native defaults must be checked in compiled output because FirebaseX2.0.2 omits iOS plist values from its install-variable handling. See [privacy review](store-privacy-review.md) and the [retention/deletion controls](store-data-retention.md). The operator confirmed 90-day server request/error logs on 2026-10-02; this is not verification of every logging layer or SDK deletion policy. On 2026-10-03, AK confirmed Analytics 2-month, BigQuery 90-day, resolved support 1-year and completed deletion-audit 1-year limits, and named 김동환 as final approver and policy/store-disclosure maintenance owner. These decisions do not establish enforcement or approve the final text. Draft finalization and physical-device acceptance remain separate. Documentation edits do not configure cleanup or publish a store release.
