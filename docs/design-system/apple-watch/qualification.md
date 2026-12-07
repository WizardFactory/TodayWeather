# Apple Watch qualification

[#3336](https://github.com/WizardFactory/TodayWeather/issues/3336) · [#3340](https://github.com/WizardFactory/TodayWeather/issues/3340) · [Spec](../../../specs/issue-3325.md) · [Delivery plan](../../../plans/issue-3325.md) · [Korean user guide](../../user/ios-app/apple-watch/README.md)

Slice A (#3336) set the deployment floor and the field-to-screen contract below. Slice E (#3340) records the [release qualification](#release-qualification): what was executed, the per-scenario findings, the default slot and freshness decisions, the rain-alert evidence gate and the TestFlight acceptance guide.

## Deployment floor

AK confirmed **watchOS 10.0** as the approved minimum deployment floor on 2026-12-05 ([decision record](https://github.com/WizardFactory/TodayWeather/issues/3336#issuecomment-7438667974)). It matches the native iOS 17 generation. The iPhone project and Core package already target iOS 17. Apple lists iPhone XS or later with iOS 17 for Series 9 and Ultra 2 on watchOS 10. Compatibility depends on the installed watchOS and iPhone OS as well as the model. For example, Series 10 starts at watchOS 11 and iOS 18. This floor preserves the iOS 17 generation and supports configurable WidgetKit complications. TodayWeather's watchOS installed-base distribution is unmeasured, and installation and pairing on a physical iOS 17/watchOS 10 pair remain downstream checks. [iPhone deployment settings](../../../ios/TodayWeather.xcodeproj/project.pbxproj) · [Apple pairing table](https://support.apple.com/en-ie/118490) · [Apple configurable complications](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget)

Reuse the **TWModel → TWDomain** dependency chain. It builds `JSONValue`, `WeatherRequests`, `WeatherConverter`, `ForecastText` and `AirQuality` directly from the iOS sources. Keep response metadata available before conversion. `TWStorage` uses `UIDevice` and is an unsuitable Watch dependency. `TWData` in turn depends on that storage; a Watch client needs its own transport and snapshot lifetime. The phone widget projection collapses readings and its refresh path uses the phone visit gate. [Core manifest](../../../ios/Core/Package.swift) · [Phone identity](../../../ios/Core/Sources/TWStorage/DeviceIdentity.swift) · [Widget projection](../../../ios/WidgetShared/WidgetWeatherProjection.swift) · [Phone refresh](../../../ios/WidgetRefresh/WidgetRefresh.swift)

## Field-to-screen contract

| Screen | Available wire data and fixture observations | Required handling |
| --- | --- | --- |
| F1 / W1 · current temperature and time | KMA `current.t1h` and `current.fieldObservations.t1h.{source,key,stationId}` when identified. Seoul has 3.3 °C from `KMA_STATION_LIVE` at KST `202611080039`. VC `thisTime[1].t1h` has 9.7 °C and local `dateObj`/ `stnDateTime` at 15:41, with no field-level observation record. For W1's sky state icon and spoken label, KMA exposes `current.skyIcon` (`moon_bigcloud`) and `current.weather` (`구름많음`), while VC exposes `thisTime[1].skyIcon` (`sun_smallcloud` in London, `cloud` in New York) and `thisTime[1].weather` (fallback `desc`). | Prefer verified provenance for the temperature itself. Domestic `stnDateTime`/ `dateObj` may describe the merged current row and `currentPubDate` is a publication marker. The VC timestamp is the server fetch time, not an observation time: `toDarkSkyDocs` in the VC converter discards `vc.currentConditions.datetimeEpoch` and writes `nowSec` (`nowSec + 1` at exactly local midnight) into `currentPoint.time`. That value becomes `thisTime[1].dateObj`/ `stnDateTime` and `pubDate.VC`. Verified KMA `current.fieldObservations.t1h` displays F1 normally. VC observation time stays unknown. An unattributed time gets the unknown state, explicit 시각 미상 in W1 details, and suppresses a current-looking face value. Keep a separate local fetch instant. On W1, map `skyIcon` to a watchOS SF Symbol and speak `weather` (fallback `desc`, then a Korean label derived from `skyIcon`) alongside the temperature; do not use `summaryWeather` for spoken sky state because it duplicates yesterday's comparison or mentions feels-like temperature. Expired, missing-temperature, absent, or unrecognized sky states omit the icon and spoken sky condition cleanly. |
| F1 / W1 · yesterday and daily range | KMA `current.yesterday` has `t1h`, date/hour and `comparisonAvailable`. The server can omit its temperature and set `missing` or `comparisonAvailable: false`. VC `thisTime[0]` becomes `currentWeather.yesterday`; London has the preceding local date at 15:00 and omits the flag. `currentWeather.today.tmn/tmx` comes from the `fromToday: 0` row in `midData.dailyData` or `daily`. | Check the previous civil date and same local hour using the location zone. KMA `24:00` rolls into the next local date. Use the native rounding rules only after eligibility checks. KMA uses `-50` for missing temperatures and skips converting that sentinel to Fahrenheit. A legitimate converted Fahrenheit reading can also equal `-50`; require source or eligibility evidence for the ambiguous value and suppress it if unresolved. Reject missing/null/nonfinite values. The captured pairs compare to −2.3 °C for Seoul, −1.2 °C for London and −5 °F for the separate Seoul imperial capture. |
| F2 / W2 · probability and valid time | Prefer raw KMA `shortest[].{dateObj,pop,pubDate}`: Seoul has 0% at 01:00 and 20% at 02:00. Use raw VC `shortest[].{dateObj,precProb}`: London has 3% at 16:00 and omits `pop`. The coarser KMA `short` and VC `hourly` use `pop`. The native converter retains a chart-oriented slice and drops `shortest`. The server keeps at most three VC `shortest[]` rows after the current time and converts their units, `time` and `dateObj` only when more than one row exists. KMA Seoul carries five `shortest[]` rows; some other KMA captures carry six. | Keep source cadence and future coverage; an absent row, invalid/out-of-range probability or unqualified interval is unknown. Keep explicit zero where provenance supports it. KMA `adjustShort` normalizes absent/−1 `short.pop` to zero, losing the distinction in that response path. VC loses it in both fields: `_getFloatItem` turns a missing (or zero) `precipProbability` into `-100`, which becomes `shortest[].precProb` 0 and, through `_max` and `precProb \|\| 0`, `hourly[].pop` 0. New York shows 0% in all three `shortest` rows. A six-hour W2 window must switch to the coarser three-hour `hourly[]` beyond the available `shortest[]` rows (three for VC, five or six for KMA), or needs a Slice C scope or backend decision. VC coarse rows can aggregate several hourly inputs. Amount windows such as `rn1Hours`/ `r06Hours` describe accumulation and cannot establish probability coverage. |
| F2 / W2 · forecast issue/expiry | KMA exposes row `shortest[].pubDate` and optional top-level `shortestPubDate` / `shortPubDate` in KST. VC London exposes `pubDate.VC` (15:41:38Z), but omits row publication and explicit interval end/validity. The server's VC response marker can come from the stored current record. | Retain attributable issue time and actual forecast valid slot separately. Preserve an unknown VC forecast cycle and avoid persistent fallback until the cycle, coverage bounds and maximum reuse can be verified. Show a time-point forecast label when only its slot is known. |
| F3 / W3 · pollutant, grade and time | KMA station rows in `airInfoList[].last`, or `current.arpltn` as a distinct reading/source. Seoul list's station is 중구. Its shared `last.dataTime` is midnight KST and `last.date` is 15:00Z on the preceding UTC date. KMA also carries per-pollutant series `airInfoList[].pollutants.{pm25,pm10,…}.hourly[]` with KST `date`. Observed rows have `val` without `pubDate` (Seoul's latest is `2026-11-08 00:00`), missing hours have `date` only, and forecast rows carry `pubDate`. `WeatherConverter` keeps `airInfoList`, and the native air scope already reads the series. VC uses `airInfo.last` (or the corresponding current air payload); London Google data has local `dataTime` 15:00 with no absolute `date` or station. Both carry `pm25Value/Grade/Str` and `pm10Value/Grade/Str`; London grades are 3 and 2 under `units.airUnit=airkorea`. VC always rebuilds `thisTime[].arpltn` and emits `airInfo = {source: arpltn.source \|\| "aqicn", last: arpltn}`, so a response without air data still carries a shell `airInfo` whose `last` holds only empty `*Index` keys. | Read values, source and time from the same record. The selected station and `current.arpltn` can differ. Shared `last.dataTime` can apply to both constituents of that reading. For KMA, a pollutant's own observation time is its latest `hourly[]` row with `val` and no `pubDate`. VC and Google expose only the shared `airInfo.last.dataTime`, with no independent per-pollutant timestamp. Treat VC air as present only when the pollutant's `pm25Value`/ `pm25Grade` (or PM10 counterpart) and `dataTime` are valid, never from the presence of `airInfo`. Keep PM10 and PM2.5 independent, concentration in µg/m³ (native `AirQuality.codeUnit` renders `㎍/㎥`), and label grades under the response's validated standard. Missing timestamp gives 시각 미상 in W3 and suppresses a live glance. Missing grade gives 자료 없음; preserve a valid sibling and never remap a provider index using an unrelated standard. Air `forecastPubDate` and forecast series dates describe forecasts. |
| W1–W5 · zone, unit, place and freshness | Top-level `name/address/country/location.{lat,long}` labels the resolved area, with no catalog ID. VC provides `timezone.timezoneId` and offset, while the Seoul capture has no top-level `timezone`; use Asia/Seoul for verified KMA. The top-level `units` echoes the six request units. `WeatherConverter` copies area fields and removes the raw timezone, units and forecast cycle metadata from its projection. | Preserve requested coordinates and units with the request, validate echoed units, and use a validated IANA zone for DST and midnight. A single offset cannot prove an unambiguous instant at a DST fold. Bind cache and in-flight fetches to Watch selection, stable saved ID or current fix identity, and units. Label the actual resolved area. Receive/fetch time belongs to diagnostics and cache bookkeeping. |

Sources: [KMA route and processing order](../../../server/routes/v000903/route.kma.v000903.js) · [KMA current, short, air and result assembly](../../../server/controllers/controllerTown24h.js) · [KMA comparison eligibility](../../../server/lib/history/observations.js) · [VC converter](../../../server/lib/VC/vcConverter.js) · [VC current and air assembly](../../../server/controllers/worldWeather/controllerWorldWeather.js) · [VC unit assembly](../../../server/controllers/worldWeather/controller.ww.units.js) · [VC response timestamp origin](../../../server/controllers/worldWeather/dsf.controller.js) · [Native converter](../../../ios/Core/Sources/TWDomain/WeatherConverter.swift) · [Native air standards](../../../ios/Core/Sources/TWDomain/AirQuality.swift) · [Native air scope](../../../ios/Core/Sources/TWDomain/Air/AirScope.swift)

## Handoff to B–D

- **B — departure and live location.** Add the Watch app and complication targets. Implement a Watch foreground Core Location adapter that requests when-in-use access, requires a fresh fix, and passes it to the coordinate request. The repo's live adapter is the phone's `CoreLocationAccess`; the server location describes the response, and the existing widget receives a prepared URL. Neither supplies a Watch fix. Give the extension a Watch-local snapshot. Test the authorized fix, refusal/no fix and phone absent with real Watch hardware when available. Cover KMA without per-field provenance, overseas with unknown observation provenance, yesterday missing/mismatched and absent/exactly 120 hours/six days since phone use. On 2026-12-05 AK decided against a backend change for the missing overseas observation time ([decision record](https://github.com/WizardFactory/TodayWeather/issues/3336#issuecomment-7438667974)). Keep [freshness rule 3](../../../specs/issue-3325.md#selection-freshness-and-presentation): verified domestic KMA displays F1 normally. Overseas VC keeps observation time unknown, suppresses live-looking face current values and renders explicit 시각 미상 in W1 details. This holds until a future backend change exposes physical observation timestamps. [Phone location adapter](../../../ios/TodayWeather/Start/CoreLocationAccess.swift) · [Native request construction](../../../ios/Core/Sources/TWDomain/Forecast/WeatherRequests.swift)
- **C — rain and air.** Retain raw rain rows and explicit optional source metadata before conversion. Validate present zero, absent probability, irregular spacing, uncovered hours, midnight and DST. VC holds at most three `shortest[]` rows and KMA five or six; continue a six-hour window with three-hour `hourly[]` or decide the window with AK. Restrict qualified rain fallback to source/cycle coverage that can be proved. Preserve per-pollutant values, optional time and stated standard, with no time borrowed from the sibling or conditions record. For KMA, check each pollutant's `pollutants.*.hourly[]` KST timestamps. Validate VC air values and `dataTime` rather than the presence of `airInfo`. If the approved experience requires distinguishing coerced KMA or VC zero probabilities, guaranteed interval ends, an attributable VC issuance time, or independent overseas (VC/Google) pollutant observation times, bring the missing metadata to AK for a release-scope or additive backend decision before claiming those behaviors.
- **D — selection and recovery.** Give Watch selections stable identities and a generation so superseded responses cannot populate the new place or units. Keep paired settings/catalog sync optional and versioned. Cover cold start without sync, removed saved places, same-place dated cache, denied/no fix, expiry, retry, and phone out of range with Watch Wi-Fi or cellular. Check DST gaps/folds using a verified zone. None of those runtime behaviors is exercised by the fixture suite.

## Reproduction and results

Source base `32d0b0bc597fa45d9de8bc2a5c3660692a58c70a`. Tested on 2026-12-05 with Xcode 27.2 (27B52), Swift 6.4.2 and watchOS SDK 27.2. The bundled Seoul and London responses are existing 2026-11-08 v000903 captures from public-coordinate requests with the private API origin omitted. The imperial capture uses a separate request. Missing-air, missing-publication and sentinel cases are corpus mutations. Tests read the bundled JSON through the production parser and converter with no network, credentials or phone state. [Fixture origin](../../../android/tools/corpus/README.md#inputs) · [Copy provenance](../../../ios/provenance/corpus.json) · [Qualification tests](../../../ios/Core/Tests/TWDomainTests/WatchWeatherContractTests.swift)

From the repository root, `swift test --package-path ios/Core --scratch-path /tmp/tw3336-host-build --jobs 6` passed 731 tests, including six qualification cases. Use the package directory for the two build commands:

```sh
cd ios/Core
xcodebuild build -scheme TWDomain -destination 'generic/platform=watchOS' \
  -derivedDataPath /tmp/tw3336-watch-dd CODE_SIGNING_ALLOWED=NO WATCHOS_DEPLOYMENT_TARGET=10.0
xcodebuild build -scheme TWDomain -destination 'generic/platform=watchOS Simulator' \
  -derivedDataPath /tmp/tw3336-watch-sim-dd CODE_SIGNING_ALLOWED=NO WATCHOS_DEPLOYMENT_TARGET=10.0
```

Both builds succeeded. `xcrun vtool -show-build` on the linked TWDomain product reports watchOS minimum 10.0 on device `arm64_32` and simulator `arm64` / `x86_64`. The generic device's additional `arm64` slice reports minimum 26.0; Xcode emits the Swift compile invocation with a 10.0 target, but binary metadata is authoritative for install compatibility. Validate the app and widget bundles on an iOS 17/watchOS 10 pair before claiming deployment support. The coordinator checked availability on this Mac: `xcodebuild -downloadPlatform watchOS -buildVersion 10.5` returned exit 70, “watchOS 10.5 is not available for download.” No watchOS 10 runtime or physical pairing was exercised.

### Isolated Watch runtime test

`xcodebuild test -scheme Core-Package` for the Watch simulator reached the build step and failed because `TWStorage.DeviceIdentity` references `UIDevice`. The TWDomain product scheme in Core has no test action. The scratch package below builds the same TWModel/TWDomain source and test suite with the same corpus and its bundle reader. It excludes the unrelated products.

From the repository root, set `WATCH_SIMULATOR_ID` to an available watchOS simulator UUID. The recorded run used the booted Apple Watch SE 3 (40 mm) on watchOS 27.2 (24S118).

```sh
probe=$(mktemp -d /tmp/tw3336-watch-probe.XXXXXX)
mkdir -p "$probe/Sources" "$probe/Tests/TWDomainTests"
cp -R ios/Core/Sources/TWModel ios/Core/Sources/TWDomain "$probe/Sources/"
cp ios/Core/Tests/TWDomainTests/WatchWeatherContractTests.swift "$probe/Tests/TWDomainTests/"
sed -n '1,/^}/p' ios/Core/Tests/TWDomainTests/CorpusSupport.swift > "$probe/Tests/TWDomainTests/CorpusSupport.swift"
cp -R ios/Core/Tests/TWDomainTests/Corpus "$probe/Tests/TWDomainTests/"
cat > "$probe/Package.swift" <<'SWIFT'
// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "WatchQualification",
    platforms: [.watchOS(.v10)],
    products: [.library(name: "TWDomain", targets: ["TWDomain"])],
    targets: [
        .target(name: "TWModel"),
        .target(name: "TWDomain", dependencies: ["TWModel"]),
        .testTarget(name: "TWDomainTests", dependencies: ["TWModel", "TWDomain"],
                    resources: [.copy("Corpus")]),
    ]
)
SWIFT
cd "$probe"
xcodebuild test -scheme WatchQualification \
  -destination "platform=watchOS Simulator,id=$WATCH_SIMULATOR_ID" \
  -derivedDataPath "$probe/DerivedData" -resultBundlePath "$probe/qualification.xcresult" \
  -only-testing:TWDomainTests/WatchWeatherContractTests \
  -parallel-testing-enabled NO WATCHOS_DEPLOYMENT_TARGET=10.0
```

The simulator run succeeded as `arm64-apple-watchos10.0-simulator`, with six Swift Testing cases and zero failures. The result covers decoding and request construction. The deployment target and the executing runtime are separate evidence. App installation, WidgetKit, pairing, background refresh and location remain downstream checks.

## Release qualification

Slice E ([#3340](https://github.com/WizardFactory/TodayWeather/issues/3340)), 2026-12-06. Source: `feature/3325-apple-watch` at `f0084e6ee` (slices A–D) with this slice's commits. On 2026-12-05 AK recorded that a physical Watch and Korean trial participants are unavailable ([decision](https://github.com/WizardFactory/TodayWeather/issues/3340#issuecomment-7434763843)): development qualification uses simulators, isolated fixtures and actual app screenshots; physical, VoiceOver, cellular and participant results stay pending until exercised; the six-person study remains a proposal; master needs AK's approval of the final SHA.

### Executed checks

Run on this Mac with Xcode 27.2 (27B52), Swift 6.4.2, watchOS SDK 27.2. No provider, legacy server, secret or private input was used.

| Check | Environment | Observed result |
| --- | --- | --- |
| Core package tests (`swift test --package-path ios/Core`) | macOS | 886 passed, 0 failed (155 of them in `TWWatchTests`) |
| `TWWatchTests` on a watchOS simulator (`TodayWeatherWatch` scheme, `test-without-building`) | Apple Watch SE 3 (40mm), watchOS 27.2 (24S118) | 155 passed, 0 failed, 0 skipped; the test bundle reads its own `Corpus` copy |
| Watch app, complication extension and test bundle, `build-for-testing` | generic watchOS Simulator, `arm64` | Succeeded |
| Generic watchOS device build (`CODE_SIGNING_ALLOWED=NO`) | generic watchOS | Succeeded; app, `TodayWeatherWatch.debug.dylib` and complication extension `arm64_32` slices declare `minos 10.0` (`otool -l`); the extra `arm64` slice declares 26.0, as in slice A |
| Release build leaves out the Debug capture launch arguments and complication previews | Release, generic watchOS (`arm64` & `arm64_32`) | Succeeded; `strings` and `nm` find 0 `TWWatchCapture`, `WatchCaptureLaunch`, or `WatchCaptureComplication` symbols in both the `TodayWeatherWatch` app and `TodayWeatherWatchWidget` extension Release binaries |
| iPhone app and test bundles, `build-for-testing`; `WatchSharingTests`, `WidgetVisitTests` (app-hosted) and `RequestSitesTests` | iPhone 17 simulator, iOS 27.2 | Build succeeded; 22 passed, 0 failed (13 `WatchSharingTests`, 1 `WidgetVisitTests`, 8 `RequestSitesTests`) |
| Corpus copy is current (`python3 ios/tools/import_corpus.py && git diff --exit-code -- ios`) | macOS | No difference; 65 + 8 files recorded in `ios/provenance/corpus.json` |
| Fixture server cases (`ios/tools/watch-manual/test_fixture_server.py`) | macOS | 12 passed: the time shift (with a British Summer Time capture date), readiness only after listening (a taken port ends it with no ready file) and a request log of route names and statuses only |
| Release CI simulator choice and verdict cases (`ios/tools/test_watch_simulator.py`, `ios/tools/test_watch_test_summary.py`) | macOS | 6 and 6 passed; on this Mac `ios/tools/watch-simulator.py --no-create` chose Apple Watch SE 3 (40mm), watchOS 27.2, nothing created |
| `TWWatchTests` under CPU load | macOS, 12 busy-loop processes on 10 cores | Two suites at once per round. Before the timing fixes below: 2 of 20 runs failed (`lateAuthorizationGrantAfterTimeoutTriggersAutoRefreshWithoutDuplicateDuringInFlightPrompt`). After: 60 of 60 `TWWatchTests` runs and 30 of 30 full-package runs passed |
| Actual app screenshots and `#if DEBUG` complication previews for the 18-step / 18-page [Korean guide](../../user/ios-app/apple-watch/README.md) | SE 3 (40mm), Korean, local fixture server | 19 screens captured, 18 used (13 live app screens + 5 Debug-only Watch Face complication slot previews driven by real `TWWatch` formatters and local fixtures); 11 weather GETs to the local server, all 200 |
| Forbidden references in `TWWatch`, `TodayWeatherWatch`, `TodayWeatherWatchWidget` (`UIKit`, `TWStorage`, `TWData`, `WidgetStore`, `WidgetVisit`, `nativeWidget.`, `applewatch/`, `client/`, `android/`) | `rg` | 0 matches; `TWWatch` depends on `TWModel` and `TWDomain` only |

The release workflow's `watch-simulator` job first ran on this slice's pull request ([run 47568502712](https://github.com/WizardFactory/TodayWeather/actions/runs/47568502712), `0846b88e2`): it chose Apple Watch SE 3 (40mm), watchOS 26.5 (23T570), on the runner, and 155 tests passed, none failed or skipped. The same pull request's PR CI failed: two `TWWatchTests` cases timed out on a loaded runner (a fixed 100 ms wait for a recovery refresh, and a 5 s bound on a peer-lease poll). Waits on fixed times in `TWWatchTests` now wait for the event itself (a signal or a condition, bounded only against a hang), and requests that a test orders are held until it releases them.

### Pending and proposed

| Item | State | Needed to close |
| --- | --- | --- |
| Install, launch and complications on a physical Watch from TestFlight | Pending | AK's TestFlight acceptance below |
| WatchConnectivity catalog delivery between a real phone and Watch | Pending (sender and receiver covered by unit tests) | Paired devices |
| GPS-only with the phone out of reach; cellular-only; airplane mode on hardware | Pending | A GPS model, a cellular model |
| VoiceOver speech | Pending. Spoken strings are unit-tested (`detailVoiceOverSpeaksVisibleW1ContentIncludingUnknownTimeAndDailyRange`, `f2NamingAnAggregatedVcSlotSaysSoInTextAndVoiceOver`); no speech was heard | A device with VoiceOver |
| Always On and tinted faces | Pending. Complication text marks its key reading `widgetAccentable()`; nothing was rendered dimmed or tinted | A device |
| watchOS 10 runtime | Pending. This Mac cannot download a watchOS 10 simulator (slice A); binaries declare 10.0 | A watchOS 10 device |
| Signed archive with the embedded Watch app | Pending. App IDs, profiles and `[sdk=watchos*]` signing lines are prerequisites ([iOS README](../../../ios/README.md#app-store-release-in-19)) | Release operator |
| On-device energy and network cost | Pending. Only simulator request counts exist | A device over a day |
| Six-person Korean formative study and the rain-alert trial (S7) | Proposed; no participant has been tested | AK's go-ahead and participants |

### Findings per scenario

| Scenario | Evidence | Finding |
| --- | --- | --- |
| S1 Departure (F1 → W1) | Screens [W1](../../user/ios-app/apple-watch/screenshots/w1-current.png), [London W1](../../user/ios-app/apple-watch/screenshots/w1-london.png) and [larger text (40 mm AccessibilityL / AX2)](../../user/ios-app/apple-watch/screenshots/w1-current-large.png); `formatsF1DepartureForNormalWarmerColderEqualAndMissingYesterday`, `detailVoiceOverSpeaksVisibleW1ContentIncludingUnknownTimeAndDailyRange`, `WatchSkyIconTests` | The first screen on 40 mm shows mode, place, 3.3° with the `cloud.moon.fill` sky state icon (London shows 9.7° with `cloud.sun.fill`), and “어제 이맘때보다 2.3° 낮음” with an arrow and text. Verified on 2026-12-08 via 159 `TWWatchTests` on macOS and watchOS Simulator (SE 3 40 mm, watchOS 27.2), refreshed 18-step Korean manual screenshots/PDF (`w1-current-large.png` in the repository is 40 mm `AccessibilityL` / AX2), and unarchived simulator smoke checks at 40 mm AX3 (`AccessibilityXL`) and 49 mm default during verification with clear dark-background icon contrast and no temperature/icon overlap or clipping. **E-2:** the observation time starts at the bottom edge and the low/high and rows are below it. Keep for the trial: ask whether wearers find the time without scrolling. |
| S2 Rain (F2 → W2) | Screens [KMA](../../user/ios-app/apple-watch/screenshots/w2-rain.png) and [VC](../../user/ios-app/apple-watch/screenshots/w2-london.png); `freshForecastStartingAfterTheWindowIsOutOfCoverageNotExpired`, `storedVcRainIsExpiredOnEveryCachedPathButStoredKmaStillDisplays` | Hourly rows, then three-hour rows, each with its interval; 0% and 자료 없음 differ; VC says 발표 시각 미상 and uses local time. **E-3:** W2 centers the highlighted interval, so on 40 mm the place and issue line scroll above the first view when the highlight is not the first row. Keep for the trial; if wearers misplace the forecast, pin the place in the header. |
| S3 Air (F3 → W3) | Screens [PM2.5 first](../../user/ios-app/apple-watch/screenshots/w3-air-pm25.png), [PM10 first](../../user/ios-app/apple-watch/screenshots/w3-air-pm10.png); `currentAndAirReadingsAreDatedAtThreeHoursAndExpiredOneSecondLater` | Pollutant, grade word, concentration and observation hour are on the first screen; the route opens the configured pollutant first. A trial capture made more than an hour after the reading showed “(이전 관측)”, as specified. |
| S4 Phone-free, six days | `watchStoreAndRefreshIgnorePhoneVisitTimestampsCompletely`, `phoneVisitStateNeverChangesWatchSelectionRefreshOrRecovery`; iPhone `WidgetVisitTests` | The Watch never reads the phone visit time; first use, 120 h and day six behave alike; the iPhone widget's five-day rule is unchanged. Physical phone-out-of-reach runs are pending. |
| S5 Offline | Screen [offline](../../user/ios-app/apple-watch/screenshots/w5-offline.png); `offlineCacheShowsItsPlaceAndTimeSuppressesExpiredCurrentAndKeepsValidRows`, `currentLocationWithoutCacheOfflineOffersRetryAndPlaces` | With the server unreachable the card reads 저장된 날씨 · 이전 위치 · 회현동 with the observation and save times; expired values are hidden; no cache offers retry and places. |
| S6 Permission, deleted place | Screens [prompt](../../user/ios-app/apple-watch/screenshots/permission-prompt.png), [denied](../../user/ios-app/apple-watch/screenshots/w5-denied.png), [removed](../../user/ios-app/apple-watch/screenshots/w5-removed.png), [W4 notice](../../user/ios-app/apple-watch/screenshots/w4-removed.png); `deniedPermissionAndNoFixOfferSavedPlacesOrIphoneGuidance`, `lateHttpResponseAfterPlaceSwitchAndAfterDeletionIsDiscarded` | **E-1 (fixed here):** on a Korean Watch the system prompt showed the app's English reason; `TodayWeatherWatch/ko.lproj/InfoPlist.strings` now gives the Korean reason (recaptured). Denial labels the previous position and never substitutes another city; a removed place is named and W4 asks for another. |
| S7 Rain-alert experiment | None | Not run: no participants and no notification implementation. See the evidence gate below. |
| Smallest size, text size | Every archived manual screen at 40 mm (including `w1-current-large.png` at 40 mm `AccessibilityL` / AX2); unarchived W1 simulator smoke checks at 40 mm `AccessibilityXL` (AX3) and 49 mm default during verification | Content wraps and scrolls; no truncation or temperature/sky-icon overlap was seen on the captured first screens. |
| Refresh cost | `f1F2F3ShareOneInFlightHTTPRequestWhenSimultaneous`, `appRefreshAndWidgetF2F3AcrossTwoCoordinatorsShareOneRequest`, `aRealPeerLeaseStillBlocksAWidgetThatDoesNotRetry` | Simultaneous face and app requests share one HTTP request in a process and across the app and extension (15 s lease). Complications fetch only for saved places and ask to reload after 30 min. The scripted capture (21 `shot` invocations: 2 state-transition launches + 19 captured screens, 18 used in the manual) logged 11 GETs to local `fixture_server.py`; the server log holds no coordinate. |

**Simulator limits (E-4).** watchOS Simulators refuse `simctl openurl` for the app scheme, take no touch or crown input and reject `simctl ui content_size`; a location grant takes effect after a reboot. The capture therefore relaunches the Debug app with its capture arguments for each screen, sets the text size preference and reboots. Because interactive system Watch Face editing is unavailable on watchOS Simulator, the 5 Watch Face complication preview screenshots in the 18-step manual (`face-*.png`) are rendered by a `#if DEBUG`-only preview view using the production `TWWatch` formatters and local fixture snapshots; interactive system face addition, Always On, monochrome tint, VoiceOver speech and content below the first screen remain pending physical TestFlight verification.

### Default slot and freshness

Recommended for AK's review, pending the proposed study:

- **Default slot.** Suggest 기온 · 어제 비교 (rectangular) as the departure default. Rain stays a selectable rectangular complication; it has no circular family. Air stays selectable in both families, with PM2.5 first unless the wearer picks PM10 when configuring it. The wearer's face configuration always wins.
- **Freshness.** Keep the implemented thresholds: current temperature and air normal through 1 hour, dated through 3 hours, then 갱신 필요; unknown observation time (VC) suppresses the face value, shows 시각 미상 in W1 and expires 3 hours after the fetch; rain rows end with their own interval, KMA cycles are reused up to 12 hours after issue, unattributed VC cycles only for 1 hour after a live fetch and never from a stored copy.
- **Advance rule.** When the study runs, five of six participants must read each glance correctly. Reading an expired value as current, or the home city as the runner's location, triggers a label or recovery revision and a retest. E-2 and E-3 are the first questions to ask.

### Rain-alert evidence gate

Rain notifications are a separate product experiment (spec follow-up scope). Before scheduling an implementation, collect and review with AK:

1. **Notice time.** For each simulated or trial alert: forecast cycle and issue time, the interval and probability that triggered it, the delivery time on the wrist, the actual onset from a station or radar record, and whether the wearer changed plans. Report the lead time before onset and the share delivered after onset over enough rain episodes to choose a lead-time target; no target is set yet.
2. **Duplicates and turning off.** Count alerts per rain episode and place. Decide the rule for a repeat (for example only when probability rises past a threshold or the interval moves earlier) and show that after turning alerts off no scheduled or pending alert is delivered.
3. **Forecast changes.** Replay successive cycles where probability falls, rises or the interval moves, and record whether the alert is updated, withdrawn or left standing, and how wearers read each case.
4. **Source limits.** Only KMA rows carry an issue time; VC rows lack it, and missing VC probabilities arrive as 0 ([field contract](#field-to-screen-contract)). Alerts for overseas places need AK's scope or backend decision first.
5. **Delivery and location.** The Watch has no guaranteed periodic wake-up and asks for location only while in use. Decide between locally scheduled notifications from the last forecast and server push (a backend change), which places can be alerted (saved places, the last fix), and measure the added requests and energy on a device.

### TestFlight acceptance by AK

Use the exact internal TestFlight candidate of the final native beta. The [Korean guide](../../user/ios-app/apple-watch/README.md#testflight-베타로-설치하고-확인하기) has the wearer's steps in Korean.

1. **Identify the build.** In TestFlight (or App Store Connect) note the version and build number. The release record maps them to the archived commit ([iOS App Store release](../../../ios/README.md#app-store-release-in-19)); check that this SHA is the approved candidate on `feature/3325-apple-watch` (or its master merge), that iOS release verification passed on it with the `watch-simulator` job, and that the archive's `Watch/TodayWeatherWatch.app` has the same version and build.
2. **Install.** Install the beta on the iPhone. On the iPhone open Watch > My Watch > Available Apps and install TodayWeather if it is not installed automatically. Record the Watch model, watchOS version and connectivity (GPS or cellular).
3. **Exercise** each row and record pass, fail or not run, with the time and what was seen. Do not record addresses or coordinates.

| Check | Action | Expected |
| --- | --- | --- |
| Location | Open the Watch app; allow location | Korean reason; W1 for 현재 위치 without opening the iPhone app |
| Departure | Read W1; scroll | Temperature with sky state icon, difference vs yesterday, observation time, low/high |
| Rain, air | Open 시간별 강수 and 대기질 | Intervals with probabilities; PM2.5 and PM10 with grade, value and time |
| Places | iPhone: add or edit saved places; Watch: 장소 선택 | Catalog arrives; choosing a place shows its weather; an iPhone selection change does not move the Watch |
| Complications | Add 기온 · 어제 비교, 강수 and 대기질 to a face; tap each | W1, W2 and W3 of the same place; stale data shows 갱신 필요 or 시각 미상 · 확인 필요 |
| Phone-free | Leave the iPhone behind (GPS: Wi-Fi; cellular: no Wi-Fi); move; reopen | Current position refreshes from the Watch; saved places still work |
| Offline | Airplane mode; reopen; turn it off | 저장된 날씨 with place and times; refresh after reconnection |
| Permission | Watch Settings > Privacy & Security > Location Services: deny, reopen, allow | 위치 권한 거부 with the previous position; current position after allowing |
| Deleted place | Delete the Watch-selected place on the iPhone | 삭제된 장소 notice; W4 offers another place |
| Accessibility | Larger text, VoiceOver, wrist down (Always On), a tinted face | Readable text and order; no meaning by color only |
| Six days | Do not open the iPhone app for six days; use the Watch | Same behavior; no request to open the phone |

AK's TestFlight results and the final SHA approval close the physical rows above; the study results close the proposed rows.
